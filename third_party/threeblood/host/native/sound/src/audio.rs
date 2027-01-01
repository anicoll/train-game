//! Runs the audio commands 40..64 and 80..84 of src/audio/commands.blood with web-audio-api.
//! host/web/gpu/audio.js is the same for the browser. The engine holds the audio state; this module only
//! builds the audio graph, schedules playback and reports ended events and analyser bytes in the
//! next frame input of src/gpu/stream.blood.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use web_audio_api::AudioBuffer;
use web_audio_api::context::{AudioContext, AudioContextOptions, BaseAudioContext};
use web_audio_api::node::{
    AnalyserNode, AudioBufferSourceNode, AudioNode, AudioScheduledSourceNode, BiquadFilterNode,
    BiquadFilterType, ChannelCountMode, ChannelMergerNode, ChannelSplitterNode, DistanceModelType, GainNode,
    PannerNode, PanningModelType,
};

use crate::effect::{self, Effect};

const CONTEXT: u32 = 40;
const LISTENER: u32 = 41;
const AUDIO: u32 = 42;
const BUFFER: u32 = 43;
const FILTER: u32 = 44;
const SET_BUFFER: u32 = 45;
const PLAY: u32 = 46;
const PAUSE: u32 = 47;
const STOP: u32 = 48;
const CONNECT: u32 = 49;
const SET_NODE_SOURCE: u32 = 50;
const DISCONNECT: u32 = 51;
const SET_FILTERS: u32 = 52;
const SET_LOOP: u32 = 53;
const SET_DETUNE: u32 = 54;
const SET_RATE: u32 = 55;
const SET_VOLUME: u32 = 56;
const MASTER_VOLUME: u32 = 57;
const LISTENER_FILTER: u32 = 58;
const ANALYSER: u32 = 59;
const DESTROY: u32 = 60;
const LISTENER_TRANSFORM: u32 = 61;
const PANNER_TRANSFORM: u32 = 62;
const PANNER_SET: u32 = 63;
const ENDED: u32 = 64;
const CHANNEL_BUFFER: u32 = 80;
const MATRIX: u32 = 81;
const EFFECT: u32 = 82;
const EFFECT_SET: u32 = 83;
const OUTPUT_DATA: u32 = 84;

const ANALYSER_BYTES: u32 = 5;
const ENDED_EVENT: u32 = 6;
const OUTPUT_SAMPLES: u32 = 7;

pub type Push = Arc<dyn Fn(u32, &[u32]) + Send + Sync>;

enum Node {
    Gain(GainNode),
    Panner(PannerNode),
    Filter(BiquadFilterNode),
    Analyser(AnalyserNode),
    Source(AudioBufferSourceNode),
    Effect(Box<Effect>),
}

impl Node {
    fn audio(&self) -> &dyn AudioNode {
        match self {
            Node::Gain(node) => node,
            Node::Panner(node) => node,
            Node::Filter(node) => node,
            Node::Analyser(node) => node,
            Node::Source(node) => node,
            Node::Effect(effect) => &effect.input,
        }
    }

    /// The node that feeds what comes after. An effect has many nodes.
    fn output(&self) -> &dyn AudioNode {
        match self {
            Node::Effect(effect) => &effect.output,
            node => node.audio(),
        }
    }

    fn disconnect(&mut self) {
        match self {
            Node::Effect(effect) => effect.disconnect(),
            node => node.audio().disconnect(),
        }
    }
}

/// The last node of a voice or of the listener.
#[derive(Clone, Copy, PartialEq)]
enum Last {
    Node(u32),
    Matrix(u32),
}

/// last node -> two channels -> split -> one analyser for each channel and domain.
struct Tap {
    from: Option<Last>,
    input: GainNode,
    split: ChannelSplitterNode,
    analysers: [Option<AnalyserNode>; 4],
}

impl Tap {
    fn disconnect(&self) {
        self.input.disconnect();
        self.split.disconnect();
        self.analysers.iter().flatten().for_each(|analyser| analyser.disconnect());
    }
}

struct ListenerRec {
    context_id: u32,
    gain_id: u32,
    filter_id: u32,
}

/// gain -> two channels -> split -> four gains -> merge -> listener. The gains are leftFromLeft, rightFromLeft,
/// leftFromRight, rightFromRight.
struct Matrix {
    input: GainNode,
    split: ChannelSplitterNode,
    gains: [GainNode; 4],
    merge: ChannelMergerNode,
}

impl Matrix {
    fn disconnect(&self) {
        self.input.disconnect();
        self.split.disconnect();
        self.gains.iter().for_each(|gain| gain.disconnect());
        self.merge.disconnect();
    }
}

struct AudioRec {
    matrix: Option<Matrix>,
    context_id: u32,
    gain_id: u32,
    panner_id: u32,
    listener_gain_id: u32,
    filters: Vec<u32>,
    connected: bool,
    source_id: u32,
    owned_source: bool,
    source_buffer_id: u32,
    progress: f64,
    started_at: f64,
    playback_rate: f64,
    looping: bool,
    duration: Option<f64>,
    buffer_id: u32,
    buffer_duration: f64,
}

struct BufferRec {
    buffer: AudioBuffer,
    released: bool,
}

struct FilterRec {
    context_id: u32,
    released: bool,
}

struct AnalyserRec {
    seq: u32,
    audio_id: u32,
    source_id: u32,
}

pub struct Audio {
    push: Push,
    sink_id: String,
    sample_rate: Option<f32>,
    device_error: Option<String>,
    contexts: HashMap<u32, AudioContext>,
    nodes: HashMap<u32, Node>,
    buffers: HashMap<u32, BufferRec>,
    listeners: HashMap<u32, ListenerRec>,
    audios: HashMap<u32, AudioRec>,
    analysers: HashMap<u32, AnalyserRec>,
    /// The analysers of output data by kind and id, and the requests of this frame.
    taps: HashMap<(u32, u32), Tap>,
    asked: Vec<[u32; 5]>,
    filters: HashMap<u32, FilterRec>,
    closed_contexts: HashSet<u32>,
    event_seq: AtomicU32,
    /// Sources that ended, as (sound, source). The end arrives on a thread of the audio library.
    finished: Arc<Mutex<Vec<(u32, u32)>>>,
}

struct Args<'a> {
    words: &'a [u32],
    at: usize,
}

impl<'a> Args<'a> {
    fn u(&mut self) -> Result<u32, String> {
        let value = self.words.get(self.at).copied().ok_or("Invalid audio command")?;
        self.at += 1;
        Ok(value)
    }
    fn f(&mut self) -> Result<f32, String> {
        self.u().map(f32::from_bits)
    }
}

impl Audio {
    /// The shipped host plays on the default output device.
    pub fn new(push: Push) -> Self {
        Self::with_options(push, String::new(), None)
    }

    /// Headless tests process the graph silently without an audio device.
    #[cfg(test)]
    fn silent(push: Push) -> Self {
        Self::with_options(push, "none".to_string(), Some(48000.0))
    }

    pub(crate) fn with_options(push: Push, sink_id: String, sample_rate: Option<f32>) -> Self {
        Self {
            push,
            sink_id,
            sample_rate,
            device_error: None,
            contexts: HashMap::new(),
            nodes: HashMap::new(),
            buffers: HashMap::new(),
            listeners: HashMap::new(),
            audios: HashMap::new(),
            analysers: HashMap::new(),
            taps: HashMap::new(),
            asked: Vec::new(),
            filters: HashMap::new(),
            closed_contexts: HashSet::new(),
            event_seq: AtomicU32::new(0),
            finished: Arc::default(),
        }
    }

    #[cfg(test)]
    pub(crate) fn device_error(&self) -> Option<&str> {
        self.device_error.as_deref()
    }

    #[cfg(test)]
    pub(crate) fn context_count(&self) -> usize {
        self.contexts.len()
    }

    fn node(&self, id: u32) -> Option<&dyn AudioNode> {
        self.nodes.get(&id).map(Node::audio)
    }

    fn node_output(&self, id: u32) -> Option<&dyn AudioNode> {
        self.nodes.get(&id).map(Node::output)
    }

    fn last(&self, kind: u32, id: u32) -> Option<Last> {
        match kind {
            1 => self.listeners.get(&id).map(|rec| {
                Last::Node(if self.nodes.contains_key(&rec.filter_id) { rec.filter_id } else { rec.gain_id })
            }),
            2 => self.audios.get(&id).map(|rec| if rec.matrix.is_some() { Last::Matrix(id) } else { Last::Node(rec.gain_id) }),
            _ => None,
        }
    }

    fn last_node(&self, last: Last) -> Option<&dyn AudioNode> {
        match last {
            Last::Node(id) => self.node_output(id),
            Last::Matrix(audio) => self.audios.get(&audio)?.matrix.as_ref().map(|matrix| &matrix.merge as &dyn AudioNode),
        }
    }

    /// A node that left, or whose id has a new node, is no longer connected to a tap.
    fn forget(&mut self, id: u32) {
        for tap in self.taps.values_mut() {
            if tap.from == Some(Last::Node(id)) {
                tap.from = None;
            }
        }
    }

    fn drop_tap(&mut self, kind: u32, id: u32) {
        if let Some(tap) = self.taps.remove(&(kind, id)) {
            tap.disconnect();
        }
    }

    /// Makes the analyser of one request and connects it to the last node.
    fn tap(&mut self, request: [u32; 5]) {
        let [kind, id, channel, domain, count] = request;
        let context_id = match kind {
            1 => self.listeners.get(&id).map(|rec| rec.context_id),
            _ => self.audios.get(&id).map(|rec| rec.context_id),
        };
        let (Some(context_id), Some(last)) = (context_id, self.last(kind, id)) else { return };
        let Some(context) = self.contexts.get(&context_id) else { return };
        if channel > 1 || domain > 1 {
            return;
        }
        let mut tap = self.taps.remove(&(kind, id)).unwrap_or_else(|| {
            let input = context.create_gain();
            input.set_channel_count(2);
            input.set_channel_count_mode(ChannelCountMode::Explicit);
            let split = context.create_channel_splitter(2);
            input.connect(&split);
            Tap { from: None, input, split, analysers: Default::default() }
        });
        if tap.from != Some(last) {
            if let Some(old) = tap.from.and_then(|from| self.last_node(from)) {
                old.disconnect_dest(&tap.input);
            }
            if let Some(from) = self.last_node(last) {
                from.connect(&tap.input);
                tap.from = Some(last);
            }
        }
        let analyser = tap.analysers[(channel * 2 + domain) as usize].get_or_insert_with(|| {
            let mut analyser = context.create_analyser();
            analyser.set_smoothing_time_constant(0.0);
            tap.split.connect_from_output_to_input(&analyser, channel as usize, 0);
            analyser
        });
        // A spectrum has half as many bins as the FFT has samples.
        let size = count.saturating_mul(domain + 1).clamp(32, 32768).next_power_of_two() as usize;
        if analyser.fft_size() != size {
            analyser.set_fft_size(size);
        }
        self.taps.insert((kind, id), tap);
        self.asked.retain(|other| other[..4] != request[..4]);
        self.asked.push(request);
    }

    /// Record 7 for each request of this frame.
    fn answer(&mut self) {
        for [kind, id, channel, domain, count] in std::mem::take(&mut self.asked) {
            let Some(tap) = self.taps.get_mut(&(kind, id)) else { continue };
            let Some(analyser) = tap.analysers[(channel * 2 + domain) as usize].as_mut() else { continue };
            let mut data = vec![0.0f32; if domain == 0 { analyser.fft_size() } else { analyser.frequency_bin_count() }];
            let count = (count as usize).min(data.len());
            let values = if domain == 0 {
                analyser.get_float_time_domain_data(&mut data);
                &data[data.len() - count..]
            } else {
                analyser.get_float_frequency_data(&mut data);
                &data[..count]
            };
            let mut payload = vec![kind, id, channel, domain, count as u32];
            payload.extend(values.iter().map(|value| value.to_bits()));
            (self.push)(OUTPUT_SAMPLES, &payload);
        }
    }

    fn buffer(&self, id: u32) -> Option<AudioBuffer> {
        self.buffers.get(&id).map(|rec| rec.buffer.clone())
    }

    fn release_buffer(&mut self, id: u32) {
        if id == 0 || !self.buffers.get(&id).is_some_and(|rec| rec.released) {
            return;
        }
        if self
            .audios
            .values()
            .any(|audio| audio.buffer_id == id || audio.source_buffer_id == id)
        {
            return;
        }
        self.buffers.remove(&id);
    }

    fn destroy_buffer(&mut self, id: u32) {
        if let Some(rec) = self.buffers.get_mut(&id) {
            rec.released = true;
        }
        self.release_buffer(id);
    }

    fn end_time(&self, context_id: u32, time_delta: f32) -> Option<f64> {
        let context = self.contexts.get(&context_id)?;
        Some(context.current_time() + f64::from(time_delta.max(0.0)))
    }

    fn output_id(rec: &AudioRec) -> u32 {
        if rec.panner_id != 0 { rec.panner_id } else { rec.gain_id }
    }

    fn chain(&self, rec: &AudioRec, connect: bool) {
        if rec.source_id == 0 || !self.nodes.contains_key(&rec.source_id) {
            return;
        }
        let out = Self::output_id(rec);
        let mut ids = Vec::with_capacity(rec.filters.len() + 2);
        ids.push(rec.source_id);
        for filter in &rec.filters {
            if self.nodes.contains_key(filter) {
                ids.push(*filter);
            }
        }
        ids.push(out);
        for pair in ids.windows(2) {
            let (Some(from), Some(to)) = (self.node_output(pair[0]), self.node(pair[1])) else {
                break;
            };
            if connect {
                from.connect(to);
            } else {
                from.disconnect_dest(to);
            }
        }
    }

    fn retire_source(&mut self, id: u32) {
        let Some(rec) = self.audios.get(&id) else { return };
        let source_id = rec.source_id;
        let owned = rec.owned_source;
        let source_buffer_id = rec.source_buffer_id;
        if rec.connected && source_id != 0 {
            self.chain(rec, false);
        }
        if owned && source_id != 0 {
            if let Some(Node::Source(source)) = self.nodes.get_mut(&source_id) {
                source.clear_onended();
                source.stop();
            }
            self.nodes.remove(&source_id);
        }
        if let Some(rec) = self.audios.get_mut(&id) {
            rec.source_id = 0;
            rec.owned_source = false;
            rec.source_buffer_id = 0;
            rec.connected = false;
        }
        self.release_buffer(source_buffer_id);
    }

    fn set_matrix(&mut self, id: u32, values: [f32; 4]) {
        let Some(rec) = self.audios.get(&id) else { return };
        let Some(context) = self.contexts.get(&rec.context_id) else { return };
        if let Some(matrix) = &rec.matrix {
            for (gain, value) in matrix.gains.iter().zip(values) {
                gain.gain().set_target_at_time(value, context.current_time(), 0.01);
            }
            return;
        }
        let input = context.create_gain();
        // Two channels, so a mono voice has its sound in both.
        input.set_channel_count(2);
        input.set_channel_count_mode(ChannelCountMode::Explicit);
        let split = context.create_channel_splitter(2);
        let merge = context.create_channel_merger(2);
        let gains = [0usize, 1, 2, 3].map(|i| {
            let gain = context.create_gain();
            gain.gain().set_value(values[i]);
            split.connect_from_output_to_input(&gain, i >> 1, 0);
            gain.connect_from_output_to_input(&merge, 0, i & 1);
            gain
        });
        input.connect(&split);
        if let Some(gain) = self.node(rec.gain_id) {
            if let Some(listener) = self.node(rec.listener_gain_id) {
                gain.disconnect_dest(listener);
                merge.connect(listener);
            }
            gain.connect(&input);
        }
        if let Some(rec) = self.audios.get_mut(&id) {
            rec.matrix = Some(Matrix { input, split, gains, merge });
        }
    }

    fn destroy_analyser(&mut self, id: u32) {
        let Some(rec) = self.analysers.remove(&id) else { return };
        if rec.source_id != 0 {
            if let (Some(source), Some(Node::Analyser(analyser))) =
                (self.nodes.get(&rec.source_id), self.nodes.get(&id))
            {
                source.audio().disconnect_dest(analyser);
            }
        }
        if let Some(Node::Analyser(analyser)) = self.nodes.remove(&id) {
            analyser.disconnect();
        }
    }

    fn destroy_audio(&mut self, id: u32) {
        if !self.audios.contains_key(&id) {
            return;
        }
        self.retire_source(id);
        self.drop_tap(2, id);
        let attached: Vec<u32> = self
            .analysers
            .iter()
            .filter(|(_, rec)| rec.audio_id == id)
            .map(|(id, _)| *id)
            .collect();
        for analyser_id in attached {
            self.destroy_analyser(analyser_id);
        }
        let Some(rec) = self.audios.remove(&id) else { return };
        let buffer_id = rec.buffer_id;
        if rec.panner_id != 0 {
            if let Some(panner) = self.nodes.remove(&rec.panner_id) {
                panner.audio().disconnect();
            }
        }
        if let Some(gain) = self.nodes.remove(&rec.gain_id) {
            gain.audio().disconnect();
        }
        if let Some(matrix) = &rec.matrix {
            matrix.disconnect();
        }
        self.release_buffer(buffer_id);
    }

    /// Frees released filters, then closed contexts, that nothing uses any more.
    fn sweep(&mut self) {
        let free: Vec<u32> = self
            .filters
            .iter()
            .filter(|(id, rec)| {
                rec.released
                    && !self.audios.values().any(|audio| audio.source_id == **id || audio.filters.contains(id))
                    && !self.listeners.values().any(|listener| listener.filter_id == **id)
            })
            .map(|(id, _)| *id)
            .collect();
        for id in free {
            self.filters.remove(&id);
            self.forget(id);
            if let Some(mut filter) = self.nodes.remove(&id) {
                filter.disconnect();
            }
        }
        let done: Vec<u32> = self
            .closed_contexts
            .iter()
            .filter(|id| {
                !self.audios.values().any(|audio| audio.context_id == **id)
                    && !self.listeners.values().any(|listener| listener.context_id == **id)
                    && !self.filters.values().any(|filter| filter.context_id == **id)
            })
            .copied()
            .collect();
        for id in done {
            self.closed_contexts.remove(&id);
            if let Some(context) = self.contexts.remove(&id) {
                context.close_sync();
            }
        }
    }

    fn destroy_listener(&mut self, id: u32) {
        self.drop_tap(1, id);
        let Some(rec) = self.listeners.remove(&id) else { return };
        if let Some(context) = self.contexts.get(&rec.context_id) {
            let destination = context.destination();
            if rec.filter_id != 0 {
                if let Some(filter) = self.node_output(rec.filter_id) {
                    filter.disconnect_dest(&destination);
                }
            }
        }
        let listener_gain_id = rec.gain_id;
        let (audio_ids, audio_gains): (Vec<u32>, Vec<u32>) = self
            .audios
            .iter()
            .filter(|(_, audio)| audio.listener_gain_id == listener_gain_id)
            .map(|(id, audio)| (*id, audio.gain_id))
            .unzip();
        for audio_id in audio_ids {
            self.retire_source(audio_id);
        }
        if let Some(listener_gain) = self.node(listener_gain_id) {
            for gain_id in audio_gains {
                let matrix = self.audios.values().find(|audio| audio.gain_id == gain_id).and_then(|audio| audio.matrix.as_ref());
                if let Some(matrix) = matrix {
                    matrix.merge.disconnect_dest(listener_gain);
                } else if let Some(gain) = self.node(gain_id) {
                    gain.disconnect_dest(listener_gain);
                }
            }
        }
        if let Some(gain) = self.nodes.remove(&listener_gain_id) {
            gain.audio().disconnect();
        }
    }

    /// Samples every registered analyser after the commands of one frame. The records reach the app
    /// in the next frame input.
    pub fn sample(&mut self) {
        self.retire_finished();
        self.answer();
        let ids: Vec<u32> = self.analysers.keys().copied().collect();
        for id in ids {
            let Some(rec) = self.analysers.get_mut(&id) else { continue };
            rec.seq = rec.seq.wrapping_add(1);
            let seq = rec.seq;
            let Some(Node::Analyser(analyser)) = self.nodes.get_mut(&id) else {
                continue;
            };
            let count = analyser.frequency_bin_count();
            let mut bytes = vec![0u8; count];
            analyser.get_byte_frequency_data(&mut bytes);
            let mut payload = Vec::with_capacity(3 + count.div_ceil(4));
            payload.extend_from_slice(&[seq, id, count as u32]);
            for chunk in bytes.chunks(4) {
                let mut word = [0u8; 4];
                word[..chunk.len()].copy_from_slice(chunk);
                payload.push(u32::from_le_bytes(word));
            }
            (self.push)(ANALYSER_BYTES, &payload);
        }
    }

    fn retire_finished(&mut self) {
        let finished = std::mem::take(&mut *self.finished.lock().unwrap());
        for (id, source_id) in finished {
            if self.audios.get(&id).is_some_and(|rec| rec.source_id == source_id) {
                self.retire_source(id);
            }
        }
    }

    pub fn run(&mut self, code: u32, words: &[u32]) -> Result<(), String> {
        self.retire_finished();
        self.apply(code, words)?;
        if !self.closed_contexts.is_empty() || self.filters.values().any(|rec| rec.released) {
            self.sweep();
        }
        Ok(())
    }

    fn apply(&mut self, code: u32, words: &[u32]) -> Result<(), String> {
        let mut args = Args { words, at: 0 };
        match code {
            CONTEXT => {
                let id = args.u()?;
                // 0 or no word: the rate of the host.
                let asked = args.u().ok().filter(|rate| *rate > 0).map(|rate| rate as f32);
                let options = AudioContextOptions {
                    sample_rate: asked.or(self.sample_rate),
                    sink_id: self.sink_id.clone(),
                    ..AudioContextOptions::default()
                };
                let context = match AudioContext::try_new(options) {
                    Ok(context) => context,
                    Err(error) if self.sink_id != "none" => {
                        let message = error.to_string();
                        eprintln!(
                            "threeblood-host: audio output unavailable ({message}); using silent output"
                        );
                        self.device_error = Some(message);
                        self.sink_id = "none".to_string();
                        self.sample_rate = Some(self.sample_rate.unwrap_or(48000.0));
                        let fallback = AudioContextOptions {
                            sample_rate: asked.or(self.sample_rate),
                            sink_id: self.sink_id.clone(),
                            ..AudioContextOptions::default()
                        };
                        AudioContext::try_new(fallback)
                            .map_err(|error| format!("audio silent fallback failed: {error}"))?
                    }
                    Err(error) => return Err(error.to_string()),
                };
                context.resume_sync();
                self.contexts.insert(id, context);
            }
            LISTENER => {
                let (id, context_id, gain_id) = (args.u()?, args.u()?, args.u()?);
                let Some(context) = self.contexts.get(&context_id) else { return Ok(()) };
                let gain = context.create_gain();
                let destination = context.destination();
                gain.connect(&destination);
                self.nodes.insert(gain_id, Node::Gain(gain));
                self.listeners.insert(id, ListenerRec { context_id, gain_id, filter_id: 0 });
            }
            AUDIO => {
                let (id, listener_id, gain_id, panner_id) =
                    (args.u()?, args.u()?, args.u()?, args.u()?);
                let Some(listener) = self.listeners.get(&listener_id) else { return Ok(()) };
                let (context_id, listener_gain_id) = (listener.context_id, listener.gain_id);
                let Some(context) = self.contexts.get(&context_id) else { return Ok(()) };
                let gain = context.create_gain();
                if let Some(listener_gain) = self.node(listener_gain_id) {
                    gain.connect(listener_gain);
                }
                if panner_id != 0 {
                    let mut panner = context.create_panner();
                    panner.set_panning_model(PanningModelType::HRTF);
                    panner.set_distance_model(DistanceModelType::Inverse);
                    panner.set_ref_distance(1.0);
                    panner.set_max_distance(10000.0);
                    panner.set_rolloff_factor(1.0);
                    panner.set_cone_inner_angle(360.0);
                    panner.set_cone_outer_angle(360.0);
                    panner.set_cone_outer_gain(0.0);
                    panner.connect(&gain);
                    self.nodes.insert(panner_id, Node::Panner(panner));
                }
                self.nodes.insert(gain_id, Node::Gain(gain));
                self.audios.insert(
                    id,
                    AudioRec {
                        matrix: None,
                        context_id,
                        gain_id,
                        panner_id,
                        listener_gain_id,
                        filters: Vec::new(),
                        connected: false,
                        source_id: 0,
                        owned_source: false,
                        source_buffer_id: 0,
                        progress: 0.0,
                        started_at: 0.0,
                        playback_rate: 1.0,
                        looping: false,
                        duration: None,
                        buffer_id: 0,
                        buffer_duration: 0.0,
                    },
                );
            }
            BUFFER => {
                let id = args.u()?;
                let context_id = args.u()?;
                let rate = args.f()?;
                let (length, from, count) = (args.u()? as usize, args.u()? as usize, args.u()? as usize);
                let Some(context) = self.contexts.get(&context_id) else { return Ok(()) };
                if from == 0 {
                    let buffer = context.create_buffer(1, length.max(1), rate);
                    self.buffers.insert(id, BufferRec { buffer, released: false });
                }
                let Some(rec) = self.buffers.get_mut(&id) else { return Ok(()) };
                let (Some(samples), Some(data)) = (
                    words.get(6..6 + count),
                    rec.buffer.get_channel_data_mut(0).get_mut(from..from + count),
                ) else {
                    return Err("Audio samples outside their buffer".to_string());
                };
                for (to, sample) in data.iter_mut().zip(samples) {
                    *to = f32::from_bits(*sample);
                }
            }
            CHANNEL_BUFFER => {
                let (id, context_id, rate) = (args.u()?, args.u()?, args.f()?);
                let (length, from, count, channels) =
                    (args.u()? as usize, args.u()? as usize, args.u()? as usize, args.u()? as usize);
                let Some(context) = self.contexts.get(&context_id) else { return Ok(()) };
                if channels == 0 || channels > 32 {
                    return Err("Invalid audio channel count".to_string());
                }
                if from == 0 {
                    let buffer = context.create_buffer(channels, (length / channels).max(1), rate);
                    self.buffers.insert(id, BufferRec { buffer, released: false });
                }
                let Some(rec) = self.buffers.get_mut(&id) else { return Ok(()) };
                let Some(samples) = words.get(7..7 + count).filter(|_| from + count <= length) else {
                    return Err("Audio samples outside their buffer".to_string());
                };
                for channel in 0..channels {
                    let data = rec.buffer.get_channel_data_mut(channel);
                    for (at, sample) in (from..).zip(samples) {
                        if at % channels == channel && let Some(to) = data.get_mut(at / channels) {
                            *to = f32::from_bits(*sample);
                        }
                    }
                }
            }
            MATRIX => {
                let id = args.u()?;
                let values = [args.f()?, args.f()?, args.f()?, args.f()?];
                self.set_matrix(id, values);
            }
            FILTER => {
                let (id, context_id, kind, frequency, q) =
                    (args.u()?, args.u()?, args.u()?, args.f()?, args.f()?);
                let Some(context) = self.contexts.get(&context_id) else { return Ok(()) };
                let mut filter = context.create_biquad_filter();
                filter.set_type(match kind {
                    1 => BiquadFilterType::Highpass,
                    2 => BiquadFilterType::Bandpass,
                    3 => BiquadFilterType::Lowshelf,
                    4 => BiquadFilterType::Highshelf,
                    5 => BiquadFilterType::Peaking,
                    6 => BiquadFilterType::Notch,
                    7 => BiquadFilterType::Allpass,
                    _ => BiquadFilterType::Lowpass,
                });
                filter.frequency().set_value(frequency);
                filter.q().set_value(q);
                self.forget(id);
                self.nodes.insert(id, Node::Filter(filter));
                self.filters.insert(id, FilterRec { context_id, released: false });
            }
            EFFECT => {
                let (id, context_id, kind) = (args.u()?, args.u()?, args.u()?);
                let Some(context) = self.contexts.get(&context_id) else { return Ok(()) };
                let (mut values, mut curve, mut impulse) = (Vec::new(), Vec::new(), None);
                if kind == effect::SHAPER {
                    for _ in 0..args.u()? {
                        curve.push(args.f()?);
                    }
                } else {
                    if kind == effect::CONVOLVER {
                        impulse = self.buffer(args.u()?);
                    }
                    let count = match kind {
                        effect::DELAY => 4,
                        effect::CHORUS => 7,
                        effect::CONVOLVER => 2,
                        _ => return Err("Unknown audio effect".to_string()),
                    };
                    for _ in 0..count {
                        values.push(args.f()?);
                    }
                }
                let made = Effect::new(context, kind, &values, curve, impulse);
                self.forget(id);
                self.nodes.insert(id, Node::Effect(Box::new(made)));
                self.filters.insert(id, FilterRec { context_id, released: false });
            }
            EFFECT_SET => {
                let (id, field, value) = (args.u()?, args.u()?, args.f()?);
                let context = self.filters.get(&id).and_then(|rec| self.contexts.get(&rec.context_id));
                if let (Some(Node::Effect(effect)), Some(context)) = (self.nodes.get(&id), context) {
                    effect.set(field as usize, value, context.current_time());
                }
            }
            OUTPUT_DATA => {
                let request = [args.u()?, args.u()?, args.u()?, args.u()?, args.u()?];
                self.tap(request);
            }
            SET_BUFFER => {
                let (id, buffer_id) = (args.u()?, args.u()?);
                let Some(rec) = self.audios.get_mut(&id) else { return Ok(()) };
                let old = rec.buffer_id;
                rec.buffer_id = buffer_id;
                if old != buffer_id {
                    self.release_buffer(old);
                }
            }
            PLAY => {
                let (id, source_id, buffer_id) = (args.u()?, args.u()?, args.u()?);
                let (delay, offset) = (args.f()?, args.f()?);
                let has_duration = args.u()?;
                let duration = args.f()?;
                let looping = args.u()? != 0;
                let (loop_start, loop_end) = (args.f()?, args.f()?);
                let (detune, rate) = (args.f()?, args.f()?);
                let Some(previous_buffer) = self.audios.get(&id).map(|rec| rec.buffer_id) else {
                    return Ok(());
                };
                self.retire_source(id);
                let Some(rec) = self.audios.get(&id) else { return Ok(()) };
                let context_id = rec.context_id;
                let progress = rec.progress;
                let Some(context) = self.contexts.get(&context_id) else { return Ok(()) };
                let mut source = context.create_buffer_source();
                let now = context.current_time();
                let buffer = self.buffer(buffer_id);
                if let Some(buffer) = &buffer {
                    source.set_buffer(buffer.clone());
                }
                source.set_loop(looping);
                source.set_loop_start(f64::from(loop_start));
                source.set_loop_end(f64::from(loop_end));
                let start_at = now + f64::from(delay);
                let start_offset = (progress + f64::from(offset)).max(0.0);
                let seq = self.event_seq.fetch_add(1, Ordering::Relaxed) + 1;
                let push = self.push.clone();
                let finished = self.finished.clone();
                source.set_onended(move |_| {
                    finished.lock().unwrap().push((id, source_id));
                    push(ENDED_EVENT, &[seq, id]);
                });
                if has_duration != 0 {
                    source.start_at_with_offset_and_duration(
                        start_at,
                        start_offset,
                        f64::from(duration),
                    );
                } else {
                    source.start_at_with_offset(start_at, start_offset);
                }
                source.detune().set_target_at_time(detune, now, 0.01);
                source.playback_rate().set_target_at_time(rate, now, 0.01);
                let buffer_duration = buffer.map(|buffer| buffer.duration()).unwrap_or(0.0);
                self.nodes.insert(source_id, Node::Source(source));
                if let Some(rec) = self.audios.get_mut(&id) {
                    rec.source_id = source_id;
                    rec.owned_source = true;
                    rec.source_buffer_id = buffer_id;
                    rec.connected = false;
                    rec.started_at = start_at;
                    rec.playback_rate = f64::from(rate);
                    rec.looping = looping;
                    rec.duration = (has_duration != 0).then_some(f64::from(duration));
                    rec.buffer_id = buffer_id;
                    rec.buffer_duration = buffer_duration;
                }
                if previous_buffer != buffer_id {
                    self.release_buffer(previous_buffer);
                }
            }
            PAUSE => {
                let id = args.u()?;
                {
                    let Some(rec) = self.audios.get_mut(&id) else { return Ok(()) };
                    if let Some(context) = self.contexts.get(&rec.context_id) {
                        let now = context.current_time();
                        rec.progress += (now - rec.started_at).max(0.0) * rec.playback_rate;
                        if rec.looping {
                            let total = rec.duration.unwrap_or(rec.buffer_duration);
                            if total > 0.0 {
                                rec.progress %= total;
                            }
                        }
                    }
                    if !rec.owned_source {
                        return Ok(());
                    }
                }
                // play() makes a new source, so this one and its samples can go.
                self.retire_source(id);
            }
            STOP => {
                let (id, delay) = (args.u()?, args.f()?);
                let Some(rec) = self.audios.get_mut(&id) else { return Ok(()) };
                rec.progress = 0.0;
                if !rec.owned_source {
                    return Ok(());
                }
                let (source_id, context_id) = (rec.source_id, rec.context_id);
                if delay <= 0.0 {
                    self.retire_source(id);
                } else if let (Some(Node::Source(source)), Some(context)) =
                    (self.nodes.get_mut(&source_id), self.contexts.get(&context_id))
                {
                    // r188 reports no end after stop().
                    let finished = self.finished.clone();
                    source.set_onended(move |_| finished.lock().unwrap().push((id, source_id)));
                    source.stop_at(context.current_time() + f64::from(delay));
                }
            }
            CONNECT => {
                let id = args.u()?;
                let Some(rec) = self.audios.get(&id) else { return Ok(()) };
                if rec.connected {
                    return Ok(());
                }
                self.chain(rec, true);
                if let Some(rec) = self.audios.get_mut(&id) {
                    rec.connected = true;
                }
            }
            SET_NODE_SOURCE => {
                let (id, node_id) = (args.u()?, args.u()?);
                if self.audios.get(&id).map(|rec| rec.owned_source).unwrap_or(false) {
                    self.retire_source(id);
                }
                if let Some(rec) = self.audios.get_mut(&id) {
                    rec.source_id = node_id;
                    rec.owned_source = false;
                    rec.connected = false;
                }
            }
            DISCONNECT => {
                let id = args.u()?;
                let Some(rec) = self.audios.get(&id) else { return Ok(()) };
                if !rec.connected {
                    return Ok(());
                }
                self.chain(rec, false);
                if let Some(rec) = self.audios.get_mut(&id) {
                    rec.connected = false;
                }
            }
            SET_FILTERS => {
                let id = args.u()?;
                let count = args.u()?;
                let mut filters = Vec::with_capacity(count as usize);
                for _ in 0..count {
                    let filter = args.u()?;
                    if self.nodes.contains_key(&filter) {
                        filters.push(filter);
                    }
                }
                let Some(rec) = self.audios.get(&id) else { return Ok(()) };
                let was_connected = rec.connected;
                if was_connected {
                    self.chain(rec, false);
                }
                if let Some(rec) = self.audios.get_mut(&id) {
                    rec.filters = filters;
                }
                if was_connected {
                    let rec = self.audios.get(&id).unwrap();
                    self.chain(rec, true);
                }
            }
            SET_LOOP => {
                let (id, looping) = (args.u()?, args.u()? != 0);
                let Some(rec) = self.audios.get_mut(&id) else { return Ok(()) };
                rec.looping = looping;
                let source_id = rec.source_id;
                if let Some(Node::Source(source)) = self.nodes.get_mut(&source_id) {
                    source.set_loop(looping);
                }
            }
            SET_DETUNE => {
                let (id, value) = (args.u()?, args.f()?);
                let Some(rec) = self.audios.get(&id) else { return Ok(()) };
                let Some(context) = self.contexts.get(&rec.context_id) else { return Ok(()) };
                if let Some(Node::Source(source)) = self.nodes.get(&rec.source_id) {
                    source.detune().set_target_at_time(value, context.current_time(), 0.01);
                }
            }
            SET_RATE => {
                let (id, value) = (args.u()?, args.f()?);
                let Some(rec) = self.audios.get_mut(&id) else { return Ok(()) };
                rec.playback_rate = f64::from(value);
                let context_id = rec.context_id;
                let source_id = rec.source_id;
                if let (Some(context), Some(Node::Source(source))) =
                    (self.contexts.get(&context_id), self.nodes.get(&source_id))
                {
                    source.playback_rate().set_target_at_time(
                        value,
                        context.current_time(),
                        0.01,
                    );
                }
            }
            SET_VOLUME => {
                let (id, value) = (args.u()?, args.f()?);
                let Some(rec) = self.audios.get(&id) else { return Ok(()) };
                let Some(context) = self.contexts.get(&rec.context_id) else { return Ok(()) };
                if let Some(Node::Gain(gain)) = self.nodes.get(&rec.gain_id) {
                    gain.gain().set_target_at_time(value, context.current_time(), 0.01);
                }
            }
            MASTER_VOLUME => {
                let (id, value) = (args.u()?, args.f()?);
                let Some(rec) = self.listeners.get(&id) else { return Ok(()) };
                let Some(context) = self.contexts.get(&rec.context_id) else { return Ok(()) };
                if let Some(Node::Gain(gain)) = self.nodes.get(&rec.gain_id) {
                    gain.gain().set_target_at_time(value, context.current_time(), 0.01);
                }
            }
            LISTENER_FILTER => {
                let (id, filter_id) = (args.u()?, args.u()?);
                let Some(rec) = self.listeners.get(&id) else { return Ok(()) };
                let (context_id, gain_id, old_filter) =
                    (rec.context_id, rec.gain_id, rec.filter_id);
                let Some(context) = self.contexts.get(&context_id) else { return Ok(()) };
                let destination = context.destination();
                let Some(Node::Gain(gain)) = self.nodes.get(&gain_id) else { return Ok(()) };
                if old_filter != 0 {
                    if let (Some(old), Some(from)) = (self.node(old_filter), self.node_output(old_filter)) {
                        gain.disconnect_dest(old);
                        from.disconnect_dest(&destination);
                    }
                } else {
                    gain.disconnect_dest(&destination);
                }
                if filter_id != 0 {
                    if let (Some(filter), Some(from)) = (self.node(filter_id), self.node_output(filter_id)) {
                        gain.connect(filter);
                        from.connect(&destination);
                        if let Some(rec) = self.listeners.get_mut(&id) {
                            rec.filter_id = filter_id;
                        }
                        return Ok(());
                    }
                }
                gain.connect(&destination);
                if let Some(rec) = self.listeners.get_mut(&id) {
                    rec.filter_id = 0;
                }
            }
            ANALYSER => {
                let (id, audio_id, fft_size) = (args.u()?, args.u()?, args.u()?);
                let Some(rec) = self.audios.get(&audio_id) else { return Ok(()) };
                let context_id = rec.context_id;
                let output_id = Self::output_id(rec);
                let Some(context) = self.contexts.get(&context_id) else { return Ok(()) };
                let mut analyser = context.create_analyser();
                analyser.set_fft_size(fft_size as usize);
                let source_id = if let Some(output) = self.node(output_id) {
                    output.connect(&analyser);
                    output_id
                } else {
                    0
                };
                self.nodes.insert(id, Node::Analyser(analyser));
                self.analysers.insert(id, AnalyserRec { seq: 0, audio_id, source_id });
            }
            DESTROY => {
                let (kind, id) = (args.u()?, args.u()?);
                match kind {
                    1 => self.destroy_listener(id),
                    2 => self.destroy_audio(id),
                    3 => self.destroy_analyser(id),
                    4 => self.destroy_buffer(id),
                    5 => {
                        if let Some(rec) = self.filters.get_mut(&id) {
                            rec.released = true;
                        }
                    }
                    6 => {
                        if self.contexts.contains_key(&id) {
                            self.closed_contexts.insert(id);
                        }
                    }
                    _ => {}
                }
            }
            LISTENER_TRANSFORM => {
                let id = args.u()?;
                let values = [
                    args.f()?,
                    args.f()?,
                    args.f()?,
                    args.f()?,
                    args.f()?,
                    args.f()?,
                    args.f()?,
                    args.f()?,
                    args.f()?,
                ];
                let time_delta = args.f()?;
                let Some(rec) = self.listeners.get(&id) else { return Ok(()) };
                let Some(end) = self.end_time(rec.context_id, time_delta) else { return Ok(()) };
                let context = self.contexts.get(&rec.context_id).unwrap();
                let listener = context.listener();
                let params = [
                    listener.position_x(),
                    listener.position_y(),
                    listener.position_z(),
                    listener.forward_x(),
                    listener.forward_y(),
                    listener.forward_z(),
                    listener.up_x(),
                    listener.up_y(),
                    listener.up_z(),
                ];
                for (param, value) in params.into_iter().zip(values) {
                    param.linear_ramp_to_value_at_time(value, end);
                }
            }
            PANNER_TRANSFORM => {
                let id = args.u()?;
                let values = [
                    args.f()?,
                    args.f()?,
                    args.f()?,
                    args.f()?,
                    args.f()?,
                    args.f()?,
                ];
                let time_delta = args.f()?;
                let Some(rec) = self.audios.get(&id) else { return Ok(()) };
                if rec.panner_id == 0 {
                    return Ok(());
                }
                let Some(end) = self.end_time(rec.context_id, time_delta) else { return Ok(()) };
                let Some(Node::Panner(panner)) = self.nodes.get(&rec.panner_id) else {
                    return Ok(());
                };
                let params = [
                    panner.position_x(),
                    panner.position_y(),
                    panner.position_z(),
                    panner.orientation_x(),
                    panner.orientation_y(),
                    panner.orientation_z(),
                ];
                for (param, value) in params.into_iter().zip(values) {
                    param.linear_ramp_to_value_at_time(value, end);
                }
            }
            PANNER_SET => {
                let (id, field) = (args.u()?, args.u()?);
                let distance = if field == 3 { Some(args.u()?) } else { None };
                let value = if field == 3 { 0.0 } else { args.f()? };
                let Some(rec) = self.audios.get(&id) else { return Ok(()) };
                let Some(Node::Panner(panner)) = self.nodes.get_mut(&rec.panner_id) else {
                    return Ok(());
                };
                match field {
                    0 => panner.set_ref_distance(f64::from(value)),
                    1 => panner.set_max_distance(f64::from(value)),
                    2 => panner.set_rolloff_factor(f64::from(value)),
                    3 => panner.set_distance_model(match distance.unwrap_or(1) {
                        0 => DistanceModelType::Linear,
                        2 => DistanceModelType::Exponential,
                        _ => DistanceModelType::Inverse,
                    }),
                    4 => panner.set_cone_inner_angle(f64::from(value)),
                    5 => panner.set_cone_outer_angle(f64::from(value)),
                    6 => panner.set_cone_outer_gain(f64::from(value)),
                    _ => {}
                }
            }
            ENDED => {
                let id = args.u()?;
                if let Some(rec) = self.audios.get_mut(&id) {
                    rec.progress = 0.0;
                }
            }
            _ => return Err(format!("Invalid audio command {code}")),
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    fn sink() -> (Push, Arc<Mutex<Vec<(u32, Vec<u32>)>>>) {
        let records = Arc::new(Mutex::new(Vec::new()));
        let sink = records.clone();
        let push: Push = Arc::new(move |kind, payload| {
            sink.lock().unwrap().push((kind, payload.to_vec()));
        });
        (push, records)
    }

    fn words(value: &[u32]) -> Vec<u32> {
        value.to_vec()
    }

    fn floats(value: &[f32]) -> Vec<u32> {
        value.iter().map(|v| v.to_bits()).collect()
    }

    fn wait(records: &Arc<Mutex<Vec<(u32, Vec<u32>)>>>, kind: u32) -> Vec<Vec<u32>> {
        let start = Instant::now();
        loop {
            let found: Vec<Vec<u32>> = records
                .lock()
                .unwrap()
                .iter()
                .filter(|(k, _)| *k == kind)
                .map(|(_, payload)| payload.clone())
                .collect();
            if !found.is_empty() || start.elapsed() > Duration::from_secs(3) {
                return found;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// Command 40 takes the sample rate of the context. 0 and no word keep the rate of the host.
    #[test]
    fn a_context_takes_its_sample_rate() {
        let mut audio = Audio::silent(Arc::new(|_, _| {}));
        assert_eq!(audio.run(CONTEXT, &words(&[1, 22050])), Ok(()));
        assert_eq!(audio.run(CONTEXT, &words(&[2, 0])), Ok(()));
        assert_eq!(audio.run(CONTEXT, &words(&[3])), Ok(()));
        let rates: Vec<f32> = [1, 2, 3].iter().map(|id| audio.contexts[id].sample_rate()).collect();
        assert_eq!(rates, [22050.0, 48000.0, 48000.0]);
    }

    fn setup(audio: &mut Audio) {
        assert_eq!(audio.run(CONTEXT, &words(&[1])), Ok(()));
        assert_eq!(audio.run(LISTENER, &words(&[10, 1, 11])), Ok(()));
        assert_eq!(audio.run(AUDIO, &words(&[20, 10, 21, 0])), Ok(()));
        assert_eq!(audio.run(AUDIO, &words(&[30, 10, 31, 32])), Ok(()));
    }

    /// The steady left and right value at the listener.
    fn rendered(audio: &Audio, listener: u32) -> impl FnMut() -> [f32; 2] + use<> {
        let rec = &audio.listeners[&listener];
        let context = &audio.contexts[&rec.context_id];
        let input = context.create_gain();
        input.set_channel_count(2);
        input.set_channel_count_mode(ChannelCountMode::Explicit);
        audio.last_node(audio.last(1, listener).unwrap()).unwrap().connect(&input);
        let split = context.create_channel_splitter(2);
        input.connect(&split);
        let mut taps = [0usize, 1].map(|channel| {
            let mut analyser = context.create_analyser();
            analyser.set_fft_size(32);
            split.connect_from_output_to_input(&analyser, channel, 0);
            analyser
        });
        move || {
            let _keep = (&input, &split);
            taps.each_mut().map(|tap| {
                let mut samples = [0f32; 32];
                tap.get_float_time_domain_data(&mut samples);
                samples[31]
            })
        }
    }

    /// The scenarios of test/sound.mjs: the command words that the browser rendered, with its expected values.
    #[test]
    fn sound_scenarios() {
        let Some(path) = std::env::var_os("SOUND_WORDS") else { return };
        let text = std::fs::read_to_string(path).unwrap();
        let mut failures = Vec::new();
        for scenario in text.split("S ").skip(1) {
            let mut lines = scenario.lines();
            let head: Vec<f32> = lines.next().unwrap().split(' ').map(|word| word.parse().unwrap()).collect();
            let (number, expected) = (head[0], [head[1], head[2]]);
            let (push, records) = sink();
            let mut audio = Audio::silent(push);
            // C: a command. R: an output record that the browser gave.
            let (mut requests, mut outputs) = (Vec::new(), Vec::new());
            for line in lines.filter(|line| !line.is_empty()) {
                let words: Vec<u32> = line[2..].split(' ').map(|word| word.parse().unwrap()).collect();
                if line.starts_with('R') {
                    outputs.push(words);
                    continue;
                }
                audio.run(words[0], &words[1..]).unwrap();
                if words[0] == OUTPUT_DATA {
                    requests.push(words);
                }
            }
            let mut read = rendered(&audio, 10);
            let start = Instant::now();
            // A busy machine starts the backend late, so wait for the value.
            let (close, values) = loop {
                std::thread::sleep(Duration::from_millis(100));
                let values = read();
                let close = values.iter().zip(expected).all(|(value, expected)| (value - expected).abs() <= 0.002);
                if close || start.elapsed() > Duration::from_secs(5) {
                    break (close, values);
                }
            };
            println!("native: scenario {number}: {values:?}, expected {expected:?}");
            if !close {
                failures.push(number);
            }
            if !requests.is_empty() {
                // The same requests again, as an app makes them in its next frame.
                records.lock().unwrap().clear();
                for words in &requests {
                    audio.run(words[0], &words[1..]).unwrap();
                }
                audio.sample();
                let answers = records.lock().unwrap().clone();
                for browser in &outputs {
                    let Some((_, native)) = answers.iter().find(|(kind, words)| *kind == OUTPUT_SAMPLES && words[..5] == browser[..5]) else {
                        println!("native: no record 7 for {:?}", &browser[..5]);
                        failures.push(number);
                        continue;
                    };
                    let value = |words: &[u32], at: usize| f32::from_bits(words[5 + at]);
                    // A spectrum has its own window in each library, so only its shape counts.
                    let same = if browser[3] == 0 {
                        (0..browser[4] as usize).all(|at| (value(native, at) - value(browser, at)).abs() <= 0.002)
                    } else {
                        (value(native, 0) - value(browser, 0)).abs() <= 1.0 && value(native, 20) < -60.0
                    };
                    println!("native: record 7 {:?}: {} {}", &browser[..5], value(native, 0), if same { "as in the browser" } else { "differs" });
                    if !same {
                        failures.push(number);
                    }
                }
            }
        }
        assert!(failures.is_empty(), "scenarios {failures:?} differ");
    }

    #[test]
    fn graph_and_analyser_work_without_an_audio_device() {
        let (push, records) = sink();
        let mut audio = Audio::silent(push);
        setup(&mut audio);
        assert_eq!(audio.contexts[&1].sample_rate(), 48000.0);

        // 440 Hz sine at 48 kHz, 0.2 s
        let rate = 48000.0f32;
        let count = 9600u32;
        let mut samples: Vec<u32> = Vec::new();
        for i in 0..count {
            let t = i as f32 / rate;
            samples.push((t * 440.0 * std::f32::consts::TAU).sin().to_bits());
        }
        let mut buffer = words(&[1, 1]);
        buffer.push(rate.to_bits());
        buffer.extend([count, 0, count]);
        buffer.extend_from_slice(&samples);
        assert_eq!(audio.run(BUFFER, &buffer), Ok(()));

        assert_eq!(audio.run(ANALYSER, &words(&[50, 20, 512])), Ok(()));
        assert_eq!(audio.run(SET_BUFFER, &words(&[20, 1])), Ok(()));
        let mut play = words(&[20, 60, 1]);
        play.extend_from_slice(&floats(&[0.0, 0.0]));
        play.push(0);
        play.extend_from_slice(&floats(&[0.0]));
        play.push(0);
        play.extend_from_slice(&floats(&[0.0, 0.0, 0.0, 1.0]));
        assert_eq!(audio.run(PLAY, &play), Ok(()));
        assert_eq!(audio.run(CONNECT, &words(&[20])), Ok(()));
        assert_eq!(audio.run(SET_VOLUME, &{
            let mut v = words(&[20]);
            v.extend_from_slice(&floats(&[0.5]));
            v
        }), Ok(()));

        // Let the silent backend render some quanta, then sample once without priming.
        // A busy machine starts the backend late, so take the first sample with sound.
        let start = Instant::now();
        let mut found;
        loop {
            std::thread::sleep(Duration::from_millis(40));
            audio.sample();
            found = wait(&records, ANALYSER_BYTES);
            let heard = found.iter().any(|payload| payload[3..].iter().any(|word| *word != 0));
            if heard || start.elapsed() > Duration::from_secs(5) { break; }
        }
        assert!(!found.is_empty(), "analyser tapped the silent audio graph");
        let payload = found.iter().find(|payload| payload[3..].iter().any(|word| *word != 0)).unwrap_or(&found[0]);
        assert_eq!(payload[0], 1);
        assert_eq!(payload[1], 50);
        assert_eq!(payload[2], 256);
        let mut bytes = Vec::new();
        for word in &payload[3..] {
            bytes.extend_from_slice(&word.to_le_bytes());
        }
        let (peak, energy) = bytes.iter().enumerate().fold((0usize, 0u32), |(peak, energy), (i, b)| {
            if *b > *bytes.get(peak).unwrap() { (i, energy + u32::from(*b)) } else { (peak, energy + u32::from(*b)) }
        });
        assert!(energy > 0, "analyser saw only silence");
        assert!((4..=6).contains(&peak), "440 Hz peak at bin {peak}");

        // The source ends on its own and reports ENDED_EVENT.
        let ended = wait(&records, ENDED_EVENT);
        assert!(!ended.is_empty(), "ended event was reported");
        assert_eq!(ended[0][1], 20);
        audio.run(ENDED, &words(&[20])).unwrap();
        assert_eq!(audio.run(PAUSE, &words(&[20])), Ok(()));
        assert_eq!(audio.run(STOP, &{
            let mut v = words(&[20]);
            v.extend_from_slice(&floats(&[0.0]));
            v
        }), Ok(()));
    }

    #[test]
    fn positional_parameters_and_filters_apply() {
        let (push, _records) = sink();
        let mut audio = Audio::silent(push);
        setup(&mut audio);
        audio.run(FILTER, &{
            let mut v = words(&[40, 1, 1]);
            v.extend_from_slice(&floats(&[300.0, 1.0]));
            v
        }).unwrap();
        audio.run(FILTER, &{
            let mut v = words(&[41, 1, 2]);
            v.extend_from_slice(&floats(&[800.0, 1.0]));
            v
        }).unwrap();
        audio.run(SET_FILTERS, &words(&[30, 2, 40, 41])).unwrap();
        audio.run(LISTENER_FILTER, &words(&[10, 40])).unwrap();
        audio.run(LISTENER_FILTER, &words(&[10, 0])).unwrap();
        audio.run(PANNER_SET, &{
            let mut v = words(&[30, 0]);
            v.extend_from_slice(&floats(&[2.0]));
            v
        }).unwrap();
        audio.run(PANNER_SET, &words(&[30, 3, 0])).unwrap();
        audio.run(PANNER_SET, &words(&[30, 3, 2])).unwrap();
        audio.run(PANNER_TRANSFORM, &{
            let mut v = words(&[30]);
            v.extend_from_slice(&floats(&[1.0, 2.0, 3.0, 0.0, 0.0, 1.0, 0.0]));
            v
        }).unwrap();
        audio.run(LISTENER_TRANSFORM, &{
            let mut v = words(&[10]);
            v.extend_from_slice(&floats(&[0.0, 0.0, 0.0, 0.0, 0.0, -1.0, 0.0, 1.0, 0.0, 0.0]));
            v
        }).unwrap();
        audio.run(MASTER_VOLUME, &{
            let mut v = words(&[10]);
            v.extend_from_slice(&floats(&[0.25]));
            v
        }).unwrap();
        assert_eq!(audio.run(SET_LOOP, &words(&[30, 1])), Ok(()));
        assert_eq!(audio.run(SET_DETUNE, &{
            let mut v = words(&[30]);
            v.extend_from_slice(&floats(&[1200.0]));
            v
        }), Ok(()));
        assert_eq!(audio.run(SET_RATE, &{
            let mut v = words(&[30]);
            v.extend_from_slice(&floats(&[0.5]));
            v
        }), Ok(()));
        // Pause the looping source created above so the test does not leave it running.
        {
            let Node::Panner(panner) = &audio.nodes[&32] else { panic!("missing panner") };
            assert_eq!(panner.ref_distance(), 2.0);
            assert_eq!(panner.distance_model(), DistanceModelType::Exponential);
        }
        audio.run(SET_NODE_SOURCE, &words(&[30, 40])).unwrap();
        audio.run(CONNECT, &words(&[30])).unwrap();
        audio.run(DISCONNECT, &words(&[30])).unwrap();
        audio.run(CONNECT, &words(&[30])).unwrap();
        assert_eq!(audio.listeners[&10].filter_id, 0);
        assert!(audio.audios[&30].connected);

        let mut buffer = words(&[2, 1]);
        buffer.push(48000.0f32.to_bits());
        buffer.extend([480, 0, 480]);
        for _ in 0..480 {
            buffer.push(0.0f32.to_bits());
        }
        audio.run(BUFFER, &buffer).unwrap();
        audio.run(SET_BUFFER, &words(&[20, 2])).unwrap();
        let mut play = words(&[20, 60, 2]);
        play.extend_from_slice(&floats(&[0.0, 0.05]));
        play.push(0);
        play.extend_from_slice(&floats(&[0.0]));
        play.push(1);
        play.extend_from_slice(&floats(&[0.05, 0.3, 100.0, 2.0]));
        audio.run(PLAY, &play).unwrap();
        {
            let Node::Source(source) = &audio.nodes[&60] else { panic!("missing source") };
            assert!(source.loop_());
            assert!((source.loop_start() - 0.05).abs() < 1e-6);
            assert!((source.loop_end() - 0.3).abs() < 1e-6);
        }
        audio.run(CONNECT, &words(&[20])).unwrap();
        std::thread::sleep(Duration::from_millis(80));
        {
            let Node::Source(source) = &audio.nodes[&60] else { panic!("missing source") };
            assert!((source.playback_rate().value() - 2.0).abs() < 0.05);
            assert!((source.detune().value() - 100.0).abs() < 10.0);
        }
        audio.run(PAUSE, &words(&[20])).unwrap();
    }

    fn looping_play(audio_id: u32, source_id: u32, buffer_id: u32) -> Vec<u32> {
        let mut play = words(&[audio_id, source_id, buffer_id]);
        play.extend_from_slice(&floats(&[0.0, 0.0]));
        play.push(0);
        play.extend_from_slice(&floats(&[0.0]));
        play.push(1);
        play.extend_from_slice(&floats(&[0.0, 0.0, 0.0, 1.0]));
        play
    }

    #[test]
    fn shipped_audio_uses_the_default_output_device() {
        let (push, _) = sink();
        let shipped = Audio::new(push);
        assert_eq!(shipped.sink_id, "");
        assert_eq!(shipped.sample_rate, None);
        let (push, _) = sink();
        let silent = Audio::silent(push);
        assert_eq!(silent.sink_id, "none");
        assert_eq!(silent.sample_rate, Some(48000.0));
    }

    #[test]
    fn audio_output_failure_does_not_stop_the_frame() {
        let (push, _records) = sink();
        let mut audio = Audio::with_options(push, "no-such-output-device".to_string(), None);
        assert_eq!(audio.run(CONTEXT, &words(&[1])), Ok(()));
        assert!(audio.device_error().is_some());
        assert_eq!(audio.context_count(), 1);
    }

    #[test]
    fn output_device_failure_falls_back_to_silent() {
        let (push, _records) = sink();
        let mut audio = Audio::with_options(push, "no-such-output-device".to_string(), None);
        assert_eq!(audio.run(CONTEXT, &words(&[1])), Ok(()));
        assert!(audio.device_error().is_some(), "the device failure was not recorded");
        assert_eq!(audio.sink_id, "none");
        assert_eq!(audio.contexts[&1].sample_rate(), 48000.0);
        assert_eq!(audio.run(LISTENER, &words(&[10, 1, 11])), Ok(()));
        assert_eq!(audio.run(AUDIO, &words(&[20, 10, 21, 0])), Ok(()));
        assert_eq!(audio.run(CONTEXT, &words(&[2])), Ok(()));
        assert_eq!(audio.context_count(), 2);
    }

    #[test]
    fn repeated_load_and_unload_releases_buffers_and_analysers() {
        let (push, _records) = sink();
        let mut audio = Audio::silent(push);
        setup(&mut audio);
        let base_buffers = audio.buffers.len();
        let base_audios = audio.audios.len();
        let base_analysers = audio.analysers.len();
        let base_nodes = audio.nodes.len();
        for round in 0..3u32 {
            let buffer_id = 100 + round;
            let audio_id = 200 + round;
            let gain_id = 300 + round;
            let analyser_id = 400 + round;
            let source_id = 500 + round;
            let mut buffer = words(&[buffer_id, 1, 48000.0f32.to_bits(), 480, 0, 480]);
            for _ in 0..480 {
                buffer.push(0.0f32.to_bits());
            }
            audio.run(BUFFER, &buffer).unwrap();
            audio.run(AUDIO, &words(&[audio_id, 10, gain_id, 0])).unwrap();
            audio.run(ANALYSER, &words(&[analyser_id, audio_id, 512])).unwrap();
            audio.run(SET_BUFFER, &words(&[audio_id, buffer_id])).unwrap();
            audio.run(PLAY, &looping_play(audio_id, source_id, buffer_id)).unwrap();
            audio.run(CONNECT, &words(&[audio_id])).unwrap();
            assert_eq!(audio.audios.len(), base_audios + 1);
            assert_eq!(audio.buffers.len(), base_buffers + 1);
            assert_eq!(audio.analysers.len(), base_analysers + 1);
            if round % 2 == 0 {
                audio.run(DESTROY, &words(&[4, buffer_id])).unwrap();
                assert_eq!(audio.buffers.len(), base_buffers + 1, "buffer released while audio owns it");
                audio.run(DESTROY, &words(&[2, audio_id])).unwrap();
            } else {
                audio.run(DESTROY, &words(&[2, audio_id])).unwrap();
                assert_eq!(audio.buffers.len(), base_buffers + 1, "audio dispose freed a live buffer handle");
                audio.run(DESTROY, &words(&[4, buffer_id])).unwrap();
            }
            assert_eq!(audio.audios.len(), base_audios);
            assert_eq!(audio.buffers.len(), base_buffers, "buffer released after audio");
            assert_eq!(audio.analysers.len(), base_analysers);
            assert_eq!(audio.nodes.len(), base_nodes, "nodes returned to baseline");
            assert!(!audio.nodes.contains_key(&analyser_id));
            assert!(!audio.nodes.contains_key(&source_id));
            assert!(!audio.nodes.contains_key(&gain_id));
        }
    }

    #[test]
    fn filters_and_contexts_return_to_baseline() {
        let (push, _records) = sink();
        let mut audio = Audio::silent(push);
        setup(&mut audio);
        let base = (audio.contexts.len(), audio.nodes.len());
        for round in 0..3u32 {
            let id = 100 + round * 10;
            let (context, listener, sound, low, high) = (id, id + 1, id + 3, id + 5, id + 6);
            audio.run(CONTEXT, &words(&[context])).unwrap();
            audio.run(LISTENER, &words(&[listener, context, id + 2])).unwrap();
            audio.run(AUDIO, &words(&[sound, listener, id + 4, 0])).unwrap();
            for filter in [low, high] {
                let mut made = words(&[filter, context, 0]);
                made.extend_from_slice(&floats(&[300.0, 1.0]));
                audio.run(FILTER, &made).unwrap();
            }
            audio.run(SET_FILTERS, &words(&[sound, 1, low])).unwrap();
            audio.run(LISTENER_FILTER, &words(&[listener, high])).unwrap();
            audio.run(PLAY, &looping_play(sound, id + 7, 0)).unwrap();
            audio.run(CONNECT, &words(&[sound])).unwrap();
            for (kind, target) in [(5, low), (5, high), (6, context)] {
                audio.run(DESTROY, &words(&[kind, target])).unwrap();
            }
            assert!(audio.nodes.contains_key(&low) && audio.nodes.contains_key(&high), "a used filter went");
            assert!(audio.contexts.contains_key(&context), "a used context closed");
            audio.run(DESTROY, &words(&[1, listener])).unwrap();
            assert!(!audio.nodes.contains_key(&high) && !audio.nodes.contains_key(&(id + 7)));
            assert!(audio.nodes.contains_key(&low) && audio.contexts.contains_key(&context));
            audio.run(DESTROY, &words(&[2, sound])).unwrap();
            assert_eq!((audio.contexts.len(), audio.nodes.len()), base);
            assert!(audio.filters.is_empty() && audio.closed_contexts.is_empty());
        }
    }

    #[test]
    fn buffer_release_waits_for_playback_ownership() {
        let (push, _records) = sink();
        let mut audio = Audio::silent(push);
        setup(&mut audio);
        for buffer_id in [1u32, 2u32] {
            let mut buffer = words(&[buffer_id, 1, 48000.0f32.to_bits(), 480, 0, 480]);
            for _ in 0..480 {
                buffer.push(0.0f32.to_bits());
            }
            audio.run(BUFFER, &buffer).unwrap();
        }
        audio.run(SET_BUFFER, &words(&[20, 1])).unwrap();
        audio.run(PLAY, &looping_play(20, 60, 1)).unwrap();
        audio.run(CONNECT, &words(&[20])).unwrap();
        audio.run(SET_BUFFER, &words(&[20, 2])).unwrap();
        audio.run(DESTROY, &words(&[4, 1])).unwrap();
        assert!(audio.buffers.contains_key(&1), "playing source lost its buffer");
        let mut stop = words(&[20]);
        stop.extend_from_slice(&floats(&[0.0]));
        audio.run(STOP, &stop).unwrap();
        assert!(!audio.buffers.contains_key(&1), "stopped source kept its buffer");
        assert!(audio.buffers.contains_key(&2));
    }

    #[test]
    fn a_source_that_ended_lets_its_samples_go() {
        let (push, records) = sink();
        let mut audio = Audio::silent(push);
        setup(&mut audio);
        // A clip of 0.1 s in two parts.
        for from in [0u32, 2400] {
            let mut part = words(&[1, 1, 48000.0f32.to_bits(), 4800, from, 2400]);
            part.extend((0..2400).map(|i| (((from + i) as f32) / 4800.0).to_bits()));
            audio.run(BUFFER, &part).unwrap();
        }
        let data = audio.buffer(1).unwrap().get_channel_data(0).to_vec();
        assert!(data.iter().enumerate().all(|(i, v)| *v == i as f32 / 4800.0));
        assert!(audio.run(BUFFER, &words(&[1, 1, 48000.0f32.to_bits(), 4800, 4799, 2, 0, 0])).is_err());
        let base = audio.nodes.len();

        // It ends on its own.
        audio.run(SET_BUFFER, &words(&[20, 1])).unwrap();
        let mut play = words(&[20, 60, 1]);
        play.extend(floats(&[0.0, 0.0]));
        play.push(0);
        play.extend(floats(&[0.0]));
        play.push(0);
        play.extend(floats(&[0.0, 0.0, 0.0, 1.0]));
        audio.run(PLAY, &play).unwrap();
        audio.run(CONNECT, &words(&[20])).unwrap();
        audio.run(SET_BUFFER, &words(&[20, 0])).unwrap();
        audio.run(DESTROY, &words(&[4, 1])).unwrap();
        assert!(audio.buffers.contains_key(&1), "a playing source lost its samples");
        assert_eq!(wait(&records, ENDED_EVENT).len(), 1);
        audio.sample();
        assert!(audio.buffers.is_empty() && audio.nodes.len() == base, "an ended source stays");

        // A stop with a delay, then a pause.
        audio.run(BUFFER, &words(&[2, 1, 48000.0f32.to_bits(), 1, 0, 1, 0])).unwrap();
        audio.run(PLAY, &looping_play(20, 61, 2)).unwrap();
        audio.run(CONNECT, &words(&[20])).unwrap();
        audio.run(STOP, &[20, 0.1f32.to_bits()]).unwrap();
        assert_eq!(audio.nodes.len(), base + 1, "the source goes before its stop time");
        let start = Instant::now();
        while audio.nodes.len() > base && start.elapsed() < Duration::from_secs(3) {
            std::thread::sleep(Duration::from_millis(10));
            audio.sample();
        }
        assert_eq!(audio.nodes.len(), base, "a source with a late stop stays");
        audio.run(PLAY, &looping_play(20, 62, 2)).unwrap();
        audio.run(PAUSE, &words(&[20])).unwrap();
        assert_eq!(audio.nodes.len(), base, "a paused source stays");
        assert_eq!(wait(&records, ENDED_EVENT).len(), 1, "stop() and pause() report an end");
    }

    #[test]
    fn destroy_and_replay_release_host_resources() {
        let (push, _records) = sink();
        let mut audio = Audio::silent(push);
        setup(&mut audio);
        let mut buffer = words(&[1, 1]);
        buffer.push(48000.0f32.to_bits());
        buffer.extend([480, 0, 480]);
        for _ in 0..480 {
            buffer.push(0.0f32.to_bits());
        }
        audio.run(BUFFER, &buffer).unwrap();
        audio.run(ANALYSER, &words(&[50, 20, 512])).unwrap();
        audio.run(SET_BUFFER, &words(&[20, 1])).unwrap();
        audio.run(PLAY, &looping_play(20, 60, 1)).unwrap();
        audio.run(CONNECT, &words(&[20])).unwrap();
        let first_nodes = audio.nodes.len();
        assert!(audio.nodes.contains_key(&60));
        audio.run(PLAY, &looping_play(20, 61, 1)).unwrap();
        audio.run(CONNECT, &words(&[20])).unwrap();
        assert!(!audio.nodes.contains_key(&60), "replaced source was retired");
        assert!(audio.nodes.contains_key(&61));
        assert_eq!(audio.nodes.len(), first_nodes, "replay keeps the host node count");

        audio.run(DESTROY, &words(&[2, 20])).unwrap();
        assert!(!audio.audios.contains_key(&20));
        assert!(!audio.nodes.contains_key(&21));
        assert!(!audio.nodes.contains_key(&61));
        assert!(!audio.nodes.contains_key(&50));
        assert!(!audio.analysers.contains_key(&50), "analyser of a destroyed audio is released");

        audio.run(DESTROY, &words(&[1, 10])).unwrap();
        assert!(!audio.listeners.contains_key(&10));
        assert!(!audio.nodes.contains_key(&11));
        assert!(audio.audios.contains_key(&30));
        audio.run(DESTROY, &words(&[2, 30])).unwrap();
        assert!(audio.nodes.is_empty(), "all audio nodes were released");
    }
}
