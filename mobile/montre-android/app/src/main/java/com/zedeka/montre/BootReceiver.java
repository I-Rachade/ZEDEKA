package com.zedeka.montre;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Montre redémarrée ou appli mise à jour : le service reprend si la montre était en service. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        WatchService.start(context);
    }
}
