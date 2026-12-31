package com.zedeka.restaurant;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

// Au démarrage de la tablette (ou après une mise à jour de l'appli) : le serveur local repart tout seul s'il est activé.
public class ServeurLocalDemarrage extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String a = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        if (ServeurLocalService.actif(context) && ServeurLocalService.installe(context)) ServeurLocalService.demarrer(context);
    }
}
