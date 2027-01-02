//! The effect nodes of audio command 82: input -> the nodes of the effect -> output, in the place of a filter. The
//! graphs are the same as effect() in host/web/gpu/audio.js.

use web_audio_api::context::{AudioContext, BaseAudioContext};
use web_audio_api::node::{
    AudioNode, AudioScheduledSourceNode, ConvolverNode, DelayNode, GainNode, OscillatorNode, WaveShaperNode,
};
use web_audio_api::{AudioBuffer, PeriodicWaveOptions};

pub const DELAY: u32 = 1;
pub const SHAPER: u32 = 2;
pub const CHORUS: u32 = 3;
pub const CONVOLVER: u32 = 4;

/// The AudioParam of one field, as an index into the nodes of the effect.
#[derive(Clone, Copy)]
enum Param {
    Time(usize),
    Gain(usize),
    Rate(usize),
}

pub struct Effect {
    pub input: GainNode,
    pub output: GainNode,
    delays: Vec<DelayNode>,
    gains: Vec<GainNode>,
    lfos: Vec<OscillatorNode>,
    shaper: Option<WaveShaperNode>,
    convolver: Option<ConvolverNode>,
    fields: Vec<Vec<Param>>,
}

impl Effect {
    /// The values are the ones of the create command of the kind, in its order.
    pub fn new(context: &AudioContext, kind: u32, values: &[f32], curve: Vec<f32>, impulse: Option<AudioBuffer>) -> Self {
        let mut effect = Self {
            input: context.create_gain(),
            output: context.create_gain(),
            delays: Vec::new(),
            gains: Vec::new(),
            lfos: Vec::new(),
            shaper: None,
            convolver: None,
            fields: Vec::new(),
        };
        let value = |at: usize| values.get(at).copied().unwrap_or(0.0);
        let gain = |from: &dyn AudioNode, to: &dyn AudioNode, value: f32| {
            let node = context.create_gain();
            node.gain().set_value(value);
            from.connect(&node);
            node.connect(to);
            node
        };
        let delayed = |seconds: f32, limit: f64, from: &GainNode| {
            let node = context.create_delay(limit);
            node.delay_time().set_value(seconds);
            from.connect(&node);
            node
        };
        match kind {
            DELAY => {
                let delay = delayed(value(0), 5.0, &effect.input);
                effect.gains.push(gain(&delay, &delay, value(1)));
                effect.gains.push(gain(&effect.input, &effect.output, value(2)));
                effect.gains.push(gain(&delay, &effect.output, value(3)));
                effect.delays.push(delay);
                effect.fields = vec![vec![Param::Time(0)], vec![Param::Gain(0)], vec![Param::Gain(1)], vec![Param::Gain(2)]];
            }
            SHAPER => {
                let mut shaper = context.create_wave_shaper();
                if curve.len() >= 2 {
                    shaper.set_curve(curve);
                }
                effect.input.connect(&shaper);
                shaper.connect(&effect.output);
                effect.shaper = Some(shaper);
            }
            CHORUS => {
                // Gain 0 is dry. Each tap then has its depth and its wet gain.
                effect.gains.push(gain(&effect.input, &effect.output, value(3)));
                for i in 0..3 {
                    let delay = delayed(value(0), 1.0, &effect.input);
                    let phase = i as f32 * std::f32::consts::FRAC_PI_2;
                    let mut lfo = context.create_oscillator();
                    lfo.set_periodic_wave(context.create_periodic_wave(PeriodicWaveOptions {
                        real: Some(vec![0.0, phase.sin()]),
                        imag: Some(vec![0.0, phase.cos()]),
                        disable_normalization: false,
                    }));
                    lfo.frequency().set_value(value(2));
                    effect.gains.push(gain(&lfo, delay.delay_time(), value(1)));
                    effect.gains.push(gain(&delay, &effect.output, value(4 + i)));
                    lfo.start();
                    effect.delays.push(delay);
                    effect.lfos.push(lfo);
                }
                effect.fields = vec![
                    (0..3).map(Param::Time).collect(),
                    (0..3).map(|i| Param::Gain(1 + 2 * i)).collect(),
                    (0..3).map(Param::Rate).collect(),
                    vec![Param::Gain(0)],
                    vec![Param::Gain(2)],
                    vec![Param::Gain(4)],
                    vec![Param::Gain(6)],
                ];
            }
            _ => {
                let mut convolver = context.create_convolver();
                convolver.set_normalize(false);
                if let Some(impulse) = impulse.filter(|impulse| [1, 2, 4].contains(&impulse.number_of_channels())) {
                    convolver.set_buffer(at_rate(impulse, context.sample_rate()));
                }
                effect.input.connect(&convolver);
                effect.gains.push(gain(&effect.input, &effect.output, value(0)));
                effect.gains.push(gain(&convolver, &effect.output, value(1)));
                effect.convolver = Some(convolver);
                effect.fields = vec![vec![], vec![Param::Gain(0)], vec![Param::Gain(1)]];
            }
        }
        effect
    }

    pub fn set(&self, field: usize, value: f32, time: f64) {
        for param in self.fields.get(field).into_iter().flatten() {
            let param = match *param {
                Param::Time(at) => self.delays[at].delay_time(),
                Param::Gain(at) => self.gains[at].gain(),
                Param::Rate(at) => self.lfos[at].frequency(),
            };
            param.set_target_at_time(value, time, 0.01);
        }
    }

    pub fn disconnect(&mut self) {
        for lfo in &mut self.lfos {
            lfo.stop();
            lfo.disconnect();
        }
        self.delays.iter().for_each(|node| node.disconnect());
        self.gains.iter().for_each(|node| node.disconnect());
        if let Some(node) = &self.shaper {
            node.disconnect();
        }
        if let Some(node) = &self.convolver {
            node.disconnect();
        }
        self.input.disconnect();
        self.output.disconnect();
    }
}

/// The convolver takes only an impulse at the rate of its context.
fn at_rate(impulse: AudioBuffer, rate: f32) -> AudioBuffer {
    if impulse.sample_rate() == rate {
        return impulse;
    }
    let step = impulse.sample_rate() / rate;
    let length = ((impulse.length() as f32 / step).round() as usize).max(1);
    let channels = (0..impulse.number_of_channels())
        .map(|channel| {
            let from = impulse.get_channel_data(channel);
            (0..length)
                .map(|i| {
                    let at = i as f64 * f64::from(step);
                    let (low, mix) = (at as usize, at.fract() as f32);
                    let first = from.get(low).copied().unwrap_or(0.0);
                    let second = from.get(low + 1).copied().unwrap_or(first);
                    // The step keeps the gain of the response.
                    (first * (1.0 - mix) + second * mix) * step
                })
                .collect()
        })
        .collect();
    AudioBuffer::from(channels, rate)
}
