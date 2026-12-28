package com.zedeka.restaurant;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Dit au site que cette application sait faire sonner les appels (frontend/src/lib/native.ts, hasCallRinger),
// et lui permet d'arrêter la sonnerie.
@CapacitorPlugin(name = "ZedekaRinger")
public class RingerPlugin extends Plugin {

    @PluginMethod
    public void stop(PluginCall call) {
        CallRinger.stopAll(getContext());
        call.resolve();
    }
}
