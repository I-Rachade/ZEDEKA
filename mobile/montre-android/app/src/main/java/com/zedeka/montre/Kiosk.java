package com.zedeka.montre;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.IntentFilter;
import android.content.Intent;

/**
 * Mode kiosque : le serveur ne peut pas quitter Zedeka Service sur la montre.
 * - Toujours : glisser vers la droite et le bouton retour ne ferment plus l'appli, et l'appli est un écran
 *   d'accueil (la couronne ramène ici quand Zedeka est choisi comme accueil).
 * - Si la montre a fait de Zedeka son propriétaire (adb shell dpm set-device-owner com.zedeka.montre/.AdminReceiver),
 *   vrai verrouillage : couronne et notifications bloquées, rien d'autre ne s'ouvre.
 * Le gérant sort du mode en maintenant 5 s le nom du serveur, puis « Quitter le mode kiosque ».
 */
final class Kiosk {
    private Kiosk() {}

    static ComponentName admin(Context c) {
        return new ComponentName(c, AdminReceiver.class);
    }

    static boolean owner(Context c) {
        DevicePolicyManager dpm = c.getSystemService(DevicePolicyManager.class);
        return dpm != null && dpm.isDeviceOwnerApp(c.getPackageName());
    }

    static boolean locked(Context c) {
        ActivityManager am = c.getSystemService(ActivityManager.class);
        return am != null && am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE;
    }

    /** Zedeka est-il l'écran d'accueil par défaut (donc ouvert à chaque démarrage de la montre) ? */
    static boolean isHome(Context c) {
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        android.content.pm.ResolveInfo r = c.getPackageManager().resolveActivity(home, android.content.pm.PackageManager.MATCH_DEFAULT_ONLY);
        return r != null && r.activityInfo != null && c.getPackageName().equals(r.activityInfo.packageName);
    }

    /** Demande à la montre de faire de Zedeka son écran d'accueil (le gérant choisit Zedeka Service, « Toujours »). */
    static void chooseHome(Activity a) {
        try {
            a.startActivity(new Intent(android.provider.Settings.ACTION_HOME_SETTINGS));
        } catch (RuntimeException noSettings) {
            // Wear OS sans cet écran de réglages : le choix de l'accueil s'ouvre directement.
            a.startActivity(Intent.createChooser(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), "Écran d'accueil"));
        }
    }

    /** À l'ouverture de l'écran : verrouille si le mode est actif. */
    static void enter(Activity a, Prefs prefs) {
        if (!prefs.kiosk()) return;
        if (owner(a)) {
            DevicePolicyManager dpm = a.getSystemService(DevicePolicyManager.class);
            dpm.setLockTaskPackages(admin(a), new String[] {a.getPackageName()});
            // Zedeka devient l'écran d'accueil : la montre revient ici même après un redémarrage.
            IntentFilter home = new IntentFilter(Intent.ACTION_MAIN);
            home.addCategory(Intent.CATEGORY_HOME);
            home.addCategory(Intent.CATEGORY_DEFAULT);
            dpm.addPersistentPreferredActivity(admin(a), home, new ComponentName(a, MainActivity.class));
            // Android 9 et plus : ni couronne, ni notifications, ni réglages rapides pendant le verrouillage.
            if (android.os.Build.VERSION.SDK_INT >= 28) dpm.setLockTaskFeatures(admin(a), DevicePolicyManager.LOCK_TASK_FEATURE_NONE);
            // Sans propriétaire, pas de verrouillage (la montre demanderait d'épingler l'écran à chaque fois) :
            // le retour et le glissement restent bloqués quand même.
            if (!locked(a)) a.startLockTask();
        }
    }

    /** Le gérant sort du mode kiosque. */
    static void leave(Activity a, Prefs prefs) {
        prefs.kiosk(false);
        try {
            if (locked(a)) a.stopLockTask();
        } catch (Exception ignored) {
            // déjà sorti
        }
        if (owner(a)) {
            DevicePolicyManager dpm = a.getSystemService(DevicePolicyManager.class);
            dpm.clearPackagePersistentPreferredActivities(admin(a), a.getPackageName());
        }
    }
}
