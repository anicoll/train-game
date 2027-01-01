package org.threeblood.app;

import android.content.pm.ApplicationInfo;
import android.os.Bundle;
import org.libsdl.app.SDLActivity;

// SDL's activity with the program of tools/native/build. A debug package takes the test settings of the host:
// am start -e STRESS_MODE capture. A release package takes only STRESS_CPU_ADAPTER.
public class GameActivity extends SDLActivity {
    @Override protected String[] getLibraries() { return new String[] { "SDL3", "wgpu_native", "threeblood_sound", "main" }; }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        Bundle extras = getIntent().getExtras();
        if (extras == null) return;
        boolean debug = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        for (String name : extras.keySet()) if (name.startsWith("STRESS_") && (debug || name.equals("STRESS_CPU_ADAPTER"))) nativeSetenv(name, extras.getString(name));
    }
}
