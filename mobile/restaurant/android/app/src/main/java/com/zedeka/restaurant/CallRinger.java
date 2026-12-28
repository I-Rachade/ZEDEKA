package com.zedeka.restaurant;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

// Appel entrant dans l'appli, appli fermée ou téléphone verrouillé : notification d'appel qui fait sonner la sonnerie
// du téléphone en boucle (comme un vrai appel) jusqu'à ce qu'on réponde, que l'appelant raccroche ou que la sonnerie
// finisse (45 s). Le serveur l'envoie en message de données Firebase (backend/src/fcm.ts, fcmMessage) :
// type « call » (sonne) ou « call-end » (s'arrête), title, body, url (écran qui répond), tag, until (fin, en ms).
// Ce fichier est le même dans chaque application qui reçoit des appels (client, livreur, restaurant, admin, marchand).
public final class CallRinger {

    static final String CHANNEL = "appels";
    static final String QUIET_CHANNEL = "appels_termines";
    static final String EXTRA_URL = "zedeka_url";
    private static final int ID = 7041;
    private static final long DEFAULT_RING_MS = 45_000;
    private static final long MAX_RING_MS = 60_000;

    // Application à l'écran : la page ouverte affiche l'appel et sonne elle-même.
    static volatile boolean foreground = false;
    private static final Set<String> ringing = ConcurrentHashMap.newKeySet();
    private static final Handler main = new Handler(Looper.getMainLooper());

    private CallRinger() {}

    static boolean handles(Map<String, String> data) {
        String type = data.get("type");
        return "call".equals(type) || "call-end".equals(type);
    }

    static void handle(Context ctx, Map<String, String> data) {
        String tag = data.get("tag");
        if (tag == null || tag.isEmpty()) tag = "call";
        if ("call".equals(data.get("type"))) ring(ctx, tag, data);
        else end(ctx, tag, data);
    }

    private static void ring(Context ctx, String tag, Map<String, String> data) {
        long until = parse(data.get("until"));
        long left = until > 0 ? until - System.currentTimeMillis() : DEFAULT_RING_MS;
        // Message arrivé après la fin de la sonnerie (téléphone hors réseau) : plus rien à faire sonner.
        if (left <= 1000) return;
        left = Math.min(left, MAX_RING_MS);
        if (foreground || !allowed(ctx)) return;
        createChannels(ctx);
        Uri tone = RingtoneManager.getActualDefaultRingtoneUri(ctx, RingtoneManager.TYPE_RINGTONE);
        if (tone == null) tone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        PendingIntent open = openIntent(ctx, tag, data.get("url"));
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_zedeka)
            .setColor(ContextCompat.getColor(ctx, R.color.zedeka_green))
            .setContentTitle(text(data.get("title"), "Appel Zedeka"))
            .setContentText(text(data.get("body"), "Touchez pour répondre dans l'appli."))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(true)
            .setContentIntent(open)
            .addAction(0, "Répondre", open)
            .setTimeoutAfter(left)
            // Avant Android 8 (le canal fait le reste ensuite) : sonnerie sur le volume de la sonnerie, vibration.
            .setSound(tone, AudioManager.STREAM_RING)
            .setVibrate(new long[] { 0, 1000, 1000, 1000, 1000 });
        Notification n = b.build();
        // La sonnerie recommence tant que la notification est là.
        n.flags |= Notification.FLAG_INSISTENT;
        ringing.add(tag);
        notify(ctx, tag, n);
        final String key = tag;
        final String title = data.get("title");
        final String url = data.get("url");
        // Sonnerie finie sans réponse : « Appel manqué », muet. (Si l'application est arrêtée entre-temps, la
        // notification disparaît seule au bout du délai, grâce à setTimeoutAfter.)
        main.postDelayed(() -> {
            if (ringing.remove(key)) quiet(ctx, key, "Appel manqué", text(title, "").replace(" vous appelle", ""), url);
        }, left);
    }

    private static void end(Context ctx, String tag, Map<String, String> data) {
        ringing.remove(tag);
        NotificationManagerCompat.from(ctx).cancel(tag, ID);
        if (!foreground) quiet(ctx, tag, text(data.get("title"), "Appel terminé"), text(data.get("body"), ""), data.get("url"));
    }

    // L'application s'ouvre : la page prend l'appel, le téléphone arrête de sonner.
    static void stopAll(Context ctx) {
        for (String tag : ringing.toArray(new String[0])) {
            ringing.remove(tag);
            NotificationManagerCompat.from(ctx).cancel(tag, ID);
        }
    }

    private static void quiet(Context ctx, String tag, String title, String body, String url) {
        if (!allowed(ctx)) return;
        createChannels(ctx);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, QUIET_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_zedeka)
            .setColor(ContextCompat.getColor(ctx, R.color.zedeka_green))
            .setContentTitle(title)
            .setContentText(body.isEmpty() ? "Touchez pour ouvrir l'appli." : body)
            .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
            .setSilent(true)
            .setAutoCancel(true)
            .setContentIntent(openIntent(ctx, tag, url));
        notify(ctx, tag, b.build());
    }

    private static void createChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Appels Zedeka", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Appels entrants dans l'appli, avec la sonnerie du téléphone");
            Uri tone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            ch.setSound(
                tone,
                new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            );
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[] { 0, 1000, 1000, 1000, 1000 });
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        if (nm.getNotificationChannel(QUIET_CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(QUIET_CHANNEL, "Appels manqués", NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("Appel manqué ou pris sur un autre appareil, sans son");
            ch.setSound(null, null);
            ch.enableVibration(false);
            nm.createNotificationChannel(ch);
        }
    }

    private static PendingIntent openIntent(Context ctx, String tag, String url) {
        Intent intent = new Intent(ctx, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_URL, url == null ? "" : url);
        return PendingIntent.getActivity(ctx, tag.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static boolean allowed(Context ctx) {
        return Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    private static void notify(Context ctx, String tag, Notification n) {
        try {
            NotificationManagerCompat.from(ctx).notify(tag, ID, n);
        } catch (SecurityException e) {
            // Notifications refusées dans les réglages du téléphone.
        }
    }

    private static long parse(String value) {
        try {
            return value == null ? 0 : Long.parseLong(value);
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static String text(String value, String fallback) {
        return value == null || value.isEmpty() ? fallback : value;
    }
}
