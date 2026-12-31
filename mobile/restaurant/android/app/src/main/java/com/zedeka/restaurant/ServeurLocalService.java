package com.zedeka.restaurant;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.Process;
import android.system.Os;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.File;

// Serveur local Zedeka DANS l'appli Restaurant (serveur-local/README.md, « tablette serveur ») : une tablette ou une
// caisse Android devient le serveur du restaurant, sans autre installation. Le service tourne en continu (premier
// plan, notification « Serveur local actif »), dans son propre processus « :serveur » : Node.js (nodejs-mobile) y
// lance le même serveur que sur un PC (box.mjs, base SQLite, site Zedeka), sur le port 8080 du Wi-Fi du restaurant.
// Le programme du serveur (JavaScript, ~40 Mo) est téléchargé une fois à l'activation (ServeurLocalPlugin) ; le code
// natif (Node.js, SQLite) est dans l'APK.
public class ServeurLocalService extends Service {
    static final String TAG = "ZedekaServeur";
    static final String PREFS = "serveur_local";
    static final String ACTIF = "actif";
    private static final String CHANNEL = "serveur_local";
    private static final int NOTIF = 4242;
    private static volatile boolean started = false;
    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;

    private native int startNode(String[] args, String[] env);

    static File base(Context c) { return new File(c.getFilesDir(), "serveur"); }
    static File programme(Context c) { return new File(base(c), "programme"); }
    static File donnees(Context c) { return new File(base(c), "donnees"); }
    static File sqlite(Context c) { return new File(c.getApplicationInfo().nativeLibraryDir, "libbetter_sqlite3.so"); }
    static boolean installe(Context c) { return new File(programme(c), "app/box.mjs").isFile(); }
    static boolean actif(Context c) { return c.getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean(ACTIF, false); }

    static void setActif(Context c, boolean on) {
        SharedPreferences.Editor e = c.getSharedPreferences(PREFS, MODE_PRIVATE).edit();
        e.putBoolean(ACTIF, on);
        e.commit();
    }

    static void demarrer(Context c) {
        ContextCompat.startForegroundService(c, new Intent(c, ServeurLocalService.class));
    }

    static void arreter(Context c) {
        c.stopService(new Intent(c, ServeurLocalService.class));
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification n = notification();
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIF, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(NOTIF, n);
        if (!actif(this) || !installe(this) || !sqlite(this).isFile()) {
            Log.w(TAG, "Serveur local non activé ou pas installé : arrêt du service");
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!started) {
            started = true;
            garderEveille();
            Thread t = new Thread(this::lancer, "serveur-local");
            t.setDaemon(true);
            t.start();
        }
        return START_STICKY;
    }

    private void lancer() {
        int code = -1;
        try {
            File prog = programme(this);
            File data = donnees(this);
            data.mkdirs();
            lierSqlite(prog);
            // Chargé ici seulement (processus « :serveur ») : l'écran de l'appli ne charge pas Node.js.
            System.loadLibrary("node");
            System.loadLibrary("serveurlocal");
            String[] env = {
                "ZEDEKA_BOX_DATA", data.getAbsolutePath(),
                "ZEDEKA_MIGRATIONS", new File(prog, "app/migrations").getAbsolutePath(),
                "ZEDEKA_SITE_DIR", new File(prog, "site").getAbsolutePath(),
                // Pas de second programme sur Android : le site tourne dans le même Node que le serveur.
                "ZEDEKA_SITE_INPROCESS", "1",
                "PORT", "8080",
                "HOME", base(this).getAbsolutePath(),
                "TMPDIR", getCacheDir().getAbsolutePath(),
                "NODE_ENV", "production",
            };
            // sans-icu.cjs : Node.js pour Android n'a pas ICU (accents de normalize(), serveur-local/android/sans-icu.mjs).
            File sansIcu = new File(prog, "app/sans-icu.cjs");
            // --preserve-symlinks : better_sqlite3.node est un lien vers lib…/libbetter_sqlite3.so ; sans cette option,
            // Node suit le lien, voit « .so » et lit le fichier comme du JavaScript.
            String[] args = sansIcu.isFile()
                ? new String[] { "node", "--preserve-symlinks", "--require", sansIcu.getAbsolutePath(), new File(prog, "app/box.mjs").getAbsolutePath() }
                : new String[] { "node", "--preserve-symlinks", new File(prog, "app/box.mjs").getAbsolutePath() };
            code = startNode(args, env);
            Log.w(TAG, "Node.js s'est arrêté (code " + code + ")");
        } catch (Throwable e) {
            Log.e(TAG, "Serveur local : échec du lancement", e);
        }
        // Node ne se relance pas dans le même processus : on arrête celui-ci, Android relance le service (START_STICKY).
        Process.killProcess(Process.myPid());
    }

    // SQLite pour Android est dans l'APK (lib/<processeur>/libbetter_sqlite3.so) : le module better-sqlite3 du
    // programme téléchargé le trouve par un lien à l'endroit où il le cherche.
    private void lierSqlite(File prog) throws Exception {
        File dir = new File(prog, "app/node_modules/better-sqlite3/build/Release");
        dir.mkdirs();
        File link = new File(dir, "better_sqlite3.node");
        link.delete();
        Os.symlink(sqlite(this).getAbsolutePath(), link.getAbsolutePath());
    }

    private void garderEveille() {
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "zedeka:serveur-local");
        wake.acquire();
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
        if (wm != null) {
            int mode = Build.VERSION.SDK_INT >= 29 ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
            wifi = wm.createWifiLock(mode, "zedeka:serveur-local");
            wifi.acquire();
        }
    }

    private Notification notification() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Serveur local", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Le serveur local du restaurant tourne sur cet appareil.");
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_zedeka)
            .setContentTitle("Serveur local actif")
            .setContentText("Les tablettes et les caisses du restaurant passent par cet appareil. Gardez-le branché.")
            .setOngoing(true)
            .setContentIntent(pi)
            .build();
    }

    @Override
    public void onDestroy() {
        // Arrêt demandé (« Désactiver ») : Node ne s'arrête pas proprement de l'extérieur, le processus entier s'arrête.
        if (wake != null && wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        super.onDestroy();
        if (started) Process.killProcess(Process.myPid());
    }
}
