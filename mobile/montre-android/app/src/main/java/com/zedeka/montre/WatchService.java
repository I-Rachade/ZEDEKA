package com.zedeka.montre;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;

import org.json.JSONObject;

import java.util.HashSet;
import java.util.Set;

/**
 * Service de la montre « en service » : lit les appels des tables toutes les 5 secondes, même écran éteint, et vibre
 * fort pour chaque nouvel appel (ou nouvelle sonnerie du client). Une notification par appel, avec « J'arrive ».
 */
public class WatchService extends Service {
    static final String CHANNEL_CALLS = "appels";
    static final String CHANNEL_DUTY = "service";
    static final String CHANNEL_TALKIE = "talkie";
    // Message du talkie : deux secousses courtes, différentes d'un appel de table.
    static final long[] TALKIE_PATTERN = {0, 250, 150, 250};
    static final int DUTY_ID = 1;
    static final long POLL_MS = 5_000;
    // Temps réel ouvert (LiveSocket) : lecture de secours seulement, le signal « changed » fait relire tout de suite.
    static final long LIVE_POLL_MS = 30_000;
    static final long ME_EVERY_MS = 60_000;
    // Vibration d'un appel : trois longues secousses, bien senties au poignet pendant le service.
    static final long[] PATTERN = {0, 600, 250, 600, 250, 900};

    /** Derniers appels lus, pour l'écran de la montre. */
    static volatile Calls latest = new Calls();
    static volatile String lastError = null;
    static volatile Runnable onChange = null;
    /** Appel d'un collègue qui sonne pour le serveur (ex. le gérant depuis « Appels ») : id et nom de l'appelant. */
    static volatile String ringId = null;
    static volatile String ringName = null;
    /** Qui appelle (ex. "owner:<restaurant>"), pour décrocher par /voice/calls/with/:peer. */
    static volatile String ringPeer = null;
    /** Appel marqué « Vu » sur la montre : elle arrête de vibrer pour lui. */
    static volatile String ringSeen = null;
    static final int RING_ID = 2;

    private HandlerThread thread;
    private Handler handler;
    private PowerManager.WakeLock wake;
    private final Set<String> rung = new HashSet<>();
    private final Set<String> shown = new HashSet<>();
    private long lastMe = 0;
    // Une seule boucle de lecture : la même tâche est retirée puis reprogrammée.
    private final Runnable tickTask = this::tick;
    private LiveSocket live;

    static void start(Context c) {
        Prefs p = new Prefs(c);
        if (!p.paired() || !p.onDuty()) return;
        Intent i = new Intent(c, WatchService.class);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
        else c.startService(i);
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, WatchService.class));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        channels(this);
        Notification n = dutyNotification();
        if (Build.VERSION.SDK_INT >= 34) startForeground(DUTY_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(DUTY_ID, n);
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "zedeka:service");
        wake.setReferenceCounted(false);
        wake.acquire();
        thread = new HandlerThread("appels");
        thread.start();
        handler = new Handler(thread.getLooper());
        handler.post(tickTask);
        live = new LiveSocket(this, handler, () -> {
            handler.removeCallbacks(tickTask);
            handler.post(tickTask);
        });
        live.start();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Relecture immédiate (écran ouvert, réponse donnée).
        if (handler != null) {
            handler.removeCallbacks(tickTask);
            handler.post(tickTask);
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        if (handler != null) handler.removeCallbacksAndMessages(null);
        if (live != null) live.stop();
        if (thread != null) thread.quitSafely();
        if (wake != null && wake.isHeld()) wake.release();
        NotificationManager nm = getSystemService(NotificationManager.class);
        for (String id : shown) nm.cancel(id.hashCode());
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void tick() {
        Prefs prefs = new Prefs(this);
        if (!prefs.paired()) {
            stopSelf();
            return;
        }
        try {
            long now = System.currentTimeMillis();
            if (now - lastMe > ME_EVERY_MS) {
                JSONObject me = Api.get(this, "/me");
                prefs.waiter(me.isNull("waiterName") ? null : me.optString("waiterName"));
                prefs.watch(me.optString("watchName"), me.optInt("watchNumber", 0));
                lastMe = now;
                // Talkie : destinataires et messages rapides (montre attribuée à un serveur seulement).
                if (prefs.waiter() != null) {
                    try {
                        Talkie.loadContacts(this);
                    } catch (Exception ignored) {
                    }
                }
            }
            Calls calls = Calls.parse(Api.get(this, "/calls"));
            latest = calls;
            lastError = null;
            alert(calls);
            if (calls.assigned) {
                try {
                    talkie(Talkie.poll(this));
                } catch (Exception ignored) {
                    // Talkie indisponible (ancien serveur) : les appels des tables continuent.
                }
                try {
                    ringing(Api.get(this, "/ringing").optJSONObject("call"));
                } catch (Exception ignored) {
                    // Ancien serveur sans /ringing : rien ne change.
                }
            }
        } catch (Api.Failure f) {
            lastError = f.getMessage();
            if (f.status == 401) {
                // Nouveau code demandé ou montre supprimée par le gérant : il faut appairer de nouveau.
                prefs.forget();
                latest = new Calls();
                notifyChange();
                stopSelf();
                return;
            }
        } catch (Exception e) {
            lastError = "Pas de connexion. Nouvel essai dans quelques secondes.";
        }
        notifyChange();
        handler.postDelayed(tickTask, live != null && live.isOpen() ? LIVE_POLL_MS : POLL_MS);
    }

    private void notifyChange() {
        // Tuile du cadran : redessinée seulement quand les appels en attente changent.
        String key = tileKey(latest);
        if (!key.equals(lastTileKey)) {
            lastTileKey = key;
            CallsTile.refresh(this);
        }
        Runnable r = onChange;
        if (r != null) new Handler(Looper.getMainLooper()).post(r);
    }

    private String lastTileKey = "";

    private static String tileKey(Calls calls) {
        StringBuilder b = new StringBuilder();
        for (Calls.Call c : calls.list) if ("OPEN".equals(c.status)) b.append(c.table).append(',');
        return b.toString();
    }

    private void alert(Calls calls) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        Set<String> nowRinging = new HashSet<>();
        Set<String> nowShown = new HashSet<>();
        boolean buzz = false;
        for (Calls.Call c : calls.list) {
            if (!"OPEN".equals(c.status) || !c.ring) continue;
            nowShown.add(c.id);
            nowRinging.add(c.ringKey());
            if (rung.contains(c.ringKey())) continue;
            buzz = true;
            nm.notify(c.id.hashCode(), callNotification(c));
        }
        // Appel pris (par soi ou un collègue) ou annulé : sa notification disparaît.
        for (String id : shown) if (!nowShown.contains(id)) nm.cancel(id.hashCode());
        shown.clear();
        shown.addAll(nowShown);
        rung.clear();
        rung.addAll(nowRinging);
        if (buzz) vibrate(this);
    }

    /** Nouveaux messages du talkie : vibration courte et notification ; joué tout de suite si l'écran est ouvert. */
    private void talkie(java.util.List<Talkie.Note> fresh) {
        if (fresh.isEmpty()) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        for (Talkie.Note n : fresh) {
            String who = n.fromName.split(" ")[0];
            String title = n.text != null ? who + " : " + n.text : "Message vocal de " + who;
            PendingIntent open = PendingIntent.getActivity(this, n.id.hashCode(), new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL_TALKIE) : new Notification.Builder(this);
            nm.notify(n.id.hashCode(), b.setSmallIcon(R.drawable.ic_notif)
                    .setContentTitle(title)
                    .setContentText("Talkie · pour " + n.toName)
                    .setCategory(Notification.CATEGORY_MESSAGE)
                    .setPriority(Notification.PRIORITY_HIGH)
                    .setVibrate(TALKIE_PATTERN)
                    .setAutoCancel(true)
                    .setTimeoutAfter(10 * 60_000)
                    .setContentIntent(open)
                    .build());
        }
        Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
        if (v != null && v.hasVibrator()) v.vibrate(VibrationEffect.createWaveform(TALKIE_PATTERN, -1));
        // Écran de la montre ouvert : le dernier message vocal se joue tout seul.
        if (onChange != null && Talkie.hasSpeaker(this)) {
            for (Talkie.Note n : fresh) {
                if (!n.audio) continue;
                try {
                    Talkie.play(this, n.id, null);
                } catch (Exception ignored) {
                }
                break;
            }
        }
    }

    /** Appel d'un collègue : vibre à chaque lecture (toutes les 5 s) tant qu'il sonne et n'est pas marqué « Vu ». */
    private void ringing(JSONObject call) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (call == null) {
            if (ringId != null) nm.cancel(RING_ID);
            ringId = null;
            ringName = null;
            ringPeer = null;
            return;
        }
        String id = call.optString("id");
        String name = call.optString("name", "Un collègue");
        boolean fresh = !id.equals(ringId);
        ringId = id;
        ringName = name;
        ringPeer = call.optString("peer", null);
        if (id.equals(ringSeen)) return;
        if (fresh) {
            PendingIntent open = PendingIntent.getActivity(this, RING_ID, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL_CALLS) : new Notification.Builder(this);
            nm.notify(RING_ID, b.setSmallIcon(R.drawable.ic_notif)
                    .setContentTitle(name + " t'appelle")
                    .setContentText("Ouvre la montre pour décrocher.")
                    .setCategory(Notification.CATEGORY_CALL)
                    .setPriority(Notification.PRIORITY_MAX)
                    .setVibrate(PATTERN)
                    .setAutoCancel(true)
                    .setContentIntent(open)
                    .setFullScreenIntent(open, true)
                    .setTimeoutAfter(60_000)
                    .build());
        }
        vibrate(this);
    }

    static void vibrate(Context c) {
        Vibrator v = (Vibrator) c.getSystemService(VIBRATOR_SERVICE);
        if (v == null || !v.hasVibrator()) return;
        if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(PATTERN, -1));
        else v.vibrate(PATTERN, -1);
    }

    private Notification callNotification(Calls.Call c) {
        PendingIntent open = PendingIntent.getActivity(this, c.id.hashCode(), new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent ack = new Intent(this, AnswerReceiver.class).setAction(AnswerReceiver.ACK).putExtra("id", c.id);
        PendingIntent ackPi = PendingIntent.getBroadcast(this, c.id.hashCode(), ack, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String title = "Table " + c.table + (c.help ? " · renfort" : "");
        String text = c.help && c.waiterName != null ? c.label + " (" + c.waiterName.split(" ")[0] + " ne répond pas)" : c.label;
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL_CALLS) : new Notification.Builder(this);
        return b.setSmallIcon(R.drawable.ic_notif)
                .setContentTitle(title)
                .setContentText(text)
                .setCategory(Notification.CATEGORY_CALL)
                .setPriority(Notification.PRIORITY_MAX)
                .setVibrate(PATTERN)
                .setAutoCancel(true)
                .setContentIntent(open)
                .setFullScreenIntent(open, true)
                .addAction(new Notification.Action.Builder(null, "J'arrive", ackPi).build())
                .build();
    }

    private Notification dutyNotification() {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL_DUTY) : new Notification.Builder(this);
        return b.setSmallIcon(R.drawable.ic_notif)
                .setContentTitle("En service")
                .setContentText("Les appels des tables font vibrer la montre.")
                .setOngoing(true)
                .setContentIntent(open)
                .build();
    }

    static void channels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel calls = new NotificationChannel(CHANNEL_CALLS, "Appels des tables", NotificationManager.IMPORTANCE_HIGH);
        calls.enableVibration(true);
        calls.setVibrationPattern(PATTERN);
        calls.setBypassDnd(true);
        nm.createNotificationChannel(calls);
        NotificationChannel talkie = new NotificationChannel(CHANNEL_TALKIE, "Talkie de l'équipe", NotificationManager.IMPORTANCE_HIGH);
        talkie.enableVibration(true);
        talkie.setVibrationPattern(TALKIE_PATTERN);
        nm.createNotificationChannel(talkie);
        NotificationChannel duty = new NotificationChannel(CHANNEL_DUTY, "En service", NotificationManager.IMPORTANCE_LOW);
        duty.setShowBadge(false);
        nm.createNotificationChannel(duty);
    }
}
