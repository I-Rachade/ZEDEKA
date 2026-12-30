package com.zedeka.montre;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.widget.Toast;

import org.json.JSONObject;

/** « J'arrive » depuis la notification, sans ouvrir l'appli. */
public class AnswerReceiver extends BroadcastReceiver {
    static final String ACK = "com.zedeka.montre.ACK";

    @Override
    public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra("id");
        if (id == null) return;
        Context app = context.getApplicationContext();
        app.getSystemService(NotificationManager.class).cancel(id.hashCode());
        PendingResult done = goAsync();
        new Thread(() -> {
            String msg;
            try {
                Api.post(app, "/calls/" + id + "/ack", new JSONObject());
                msg = "Le client voit que vous arrivez";
            } catch (Api.Failure f) {
                msg = f.getMessage();
            } catch (Exception e) {
                msg = "Pas de connexion : réessayez";
            }
            final String text = msg;
            new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> Toast.makeText(app, text, Toast.LENGTH_SHORT).show());
            WatchService.start(app);
            done.finish();
        }).start();
    }
}
