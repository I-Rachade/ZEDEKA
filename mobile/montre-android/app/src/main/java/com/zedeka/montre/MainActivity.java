package com.zedeka.montre;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

/**
 * Écran de la montre, construit en code (pas de dépendance) :
 * - pas encore appairée : saisie du code à 6 chiffres donné par le gérant (page Montres des serveurs) ;
 * - appairée : les appels des tables du serveur, avec « J'arrive » puis « Fait ».
 */
public class MainActivity extends Activity {
    static final int GREEN = Color.parseColor("#0E7C4A");
    static final int RED = Color.parseColor("#C0362C");
    static final int AMBER = Color.parseColor("#B76E00");
    static final int CARD = Color.parseColor("#1F2A24");
    static final int MUTED = Color.parseColor("#A7B3AC");

    private Prefs prefs;
    private LinearLayout root;
    private ScrollView scroll;
    /** Dernier message du talkie déjà montré : un nouveau message fait remonter l'écran jusqu'à lui. */
    private String lastNoteShown = null;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private boolean settings = false;
    private boolean busy = false;
    /** Saisie du code de sortie du kiosque : l'écran ne se redessine pas (le code tapé resterait effacé). */
    private boolean exitPrompt = false;
    private final Runnable clock = new Runnable() {
        @Override
        public void run() {
            render();
            ui.postDelayed(this, 30_000);
        }
    };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = new Prefs(this);
        WatchService.channels(this);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.BLACK);
        scroll.setFillViewport(true);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        // Écran rond : marges larges en haut et sur les côtés.
        root.setPadding(dp(18), dp(26), dp(18), dp(40));
        scroll.addView(root);
        setContentView(scroll);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        WatchService.onChange = this::render;
        WatchService.start(this);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        ui.post(clock);
        if (prefs.paired()) Kiosk.enter(this, prefs);
    }

    /** Mode kiosque : le bouton retour ne ferme pas l'appli. */
    @Override
    public void onBackPressed() {
        if (exitPrompt) {
            exitPrompt = false;
            settings = false;
            render();
            return;
        }
        if (settings) {
            settings = false;
            render();
            return;
        }
        if (prefs.paired() && prefs.kiosk()) return;
        super.onBackPressed();
    }

    @Override
    protected void onPause() {
        WatchService.onChange = null;
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        ui.removeCallbacks(clock);
        super.onPause();
    }

    private void render() {
        // Pendant un enregistrement, l'écran ne bouge pas (le bouton « Parler » doit rester sous le doigt).
        if (recorder != null || exitPrompt) return;
        root.removeAllViews();
        if (settings) renderSettings();
        else if (!prefs.paired()) renderPairing();
        else renderCalls();
    }

    // --- Appairage ---

    private void renderPairing() {
        root.addView(title("Zedeka Service"));
        root.addView(muted("Tapez le code à 6 chiffres donné par le gérant (page Montres des serveurs)."));
        EditText code = new EditText(this);
        code.setInputType(InputType.TYPE_CLASS_NUMBER);
        code.setImeOptions(EditorInfo.IME_ACTION_DONE);
        code.setHint("000000");
        code.setGravity(Gravity.CENTER);
        code.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26);
        code.setTextColor(Color.WHITE);
        code.setHintTextColor(MUTED);
        code.setLetterSpacing(0.15f);
        root.addView(code, wide());
        Button go = button("Connecter la montre", GREEN);
        go.setOnClickListener(v -> pair(code.getText().toString().trim()));
        code.setOnEditorActionListener((v, a, e) -> {
            pair(code.getText().toString().trim());
            return true;
        });
        root.addView(go);
        Button srv = button("Adresse du serveur", CARD);
        srv.setOnClickListener(v -> {
            settings = true;
            render();
        });
        root.addView(srv);
    }

    private void pair(String code) {
        if (!code.matches("\\d{6}")) {
            toast("Le code a 6 chiffres");
            return;
        }
        if (busy) return;
        busy = true;
        new Thread(() -> {
            String error = null;
            try {
                JSONObject body = new JSONObject().put("code", code).put("platform", "WEAR_OS");
                JSONObject r = Api.post(this, "/pair", body);
                prefs.paired(r.getString("token"), r.optString("watchName"), r.optString("restaurantName"));
                prefs.waiter(r.isNull("waiterName") ? null : r.optString("waiterName"));
                prefs.onDuty(true);
            } catch (Api.Failure f) {
                error = f.getMessage();
            } catch (Exception e) {
                error = "Pas de connexion. Vérifiez le Wi-Fi de la montre.";
            }
            final String err = error;
            ui.post(() -> {
                busy = false;
                if (err != null) toast(err);
                else {
                    WatchService.start(this);
                    askBackground();
                }
                render();
            });
        }).start();
    }

    // --- Réglage : adresse du serveur (cloud par défaut, ou serveur local du restaurant) ---

    private void renderSettings() {
        root.addView(title("Adresse du serveur"));
        root.addView(muted("Laissez l'adresse Zedeka, sauf si le restaurant a un serveur local (ex. http://192.168.1.10:8080)."));
        EditText url = new EditText(this);
        url.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        url.setText(prefs.server());
        url.setTextColor(Color.WHITE);
        url.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        root.addView(url, wide());
        Button save = button("Enregistrer", GREEN);
        save.setOnClickListener(v -> {
            String s = url.getText().toString().trim();
            if (!s.matches("https?://.+")) {
                toast("L'adresse commence par http:// ou https://");
                return;
            }
            prefs.server(s);
            settings = false;
            render();
        });
        root.addView(save);
        Button reset = button("Adresse Zedeka", CARD);
        reset.setOnClickListener(v -> {
            prefs.server(Prefs.DEFAULT_SERVER);
            settings = false;
            render();
        });
        root.addView(reset);
        if (prefs.paired()) {
            Button kiosk = button(prefs.kiosk() ? "Quitter le mode kiosque" : "Bloquer la montre (kiosque)", CARD);
            kiosk.setOnClickListener(v -> {
                if (prefs.kiosk()) {
                    askExitCode();
                    return;
                } else {
                    prefs.kiosk(true);
                    Kiosk.enter(this, prefs);
                }
                settings = false;
                render();
            });
            root.addView(kiosk);
        }
    }

    /** Sortie du mode kiosque : code à 6 chiffres affiché au gérant sur la page Montres du backoffice. */
    private void askExitCode() {
        exitPrompt = true;
        root.removeAllViews();
        root.addView(title("Code du gérant"));
        root.addView(muted("Le code est sur la page Montres des serveurs du backoffice."));
        EditText code = new EditText(this);
        code.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        code.setTextColor(Color.WHITE);
        code.setGravity(Gravity.CENTER);
        code.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        root.addView(code, wide());
        Button ok = button("Quitter le mode kiosque", RED);
        ok.setOnClickListener(v -> {
            String typed = code.getText().toString().trim();
            if (busy) return;
            busy = true;
            new Thread(() -> {
                String error = null;
                try {
                    Api.post(this, "/kiosk/exit", new JSONObject().put("code", typed));
                } catch (Api.Failure f) {
                    error = f.getMessage();
                } catch (Exception e) {
                    error = "Pas de connexion : réessayez";
                }
                final String err = error;
                ui.post(() -> {
                    busy = false;
                    if (err != null) {
                        toast(err);
                        return;
                    }
                    Kiosk.leave(this, prefs);
                    toast("Mode kiosque coupé");
                    exitPrompt = false;
                    settings = false;
                    render();
                });
            }).start();
        });
        root.addView(ok);
        Button cancel = button("Annuler", CARD);
        cancel.setOnClickListener(v -> {
            exitPrompt = false;
            settings = false;
            render();
        });
        root.addView(cancel);
    }

    // --- Appels des tables ---

    private void renderCalls() {
        String waiter = prefs.waiter();
        root.addView(muted(prefs.restaurantName()));
        TextView name = title(waiter != null ? waiter.split(" ")[0] : "Montre en attente");
        // Gérant : maintenir 5 s le nom ouvre les réglages (sortie du mode kiosque).
        Runnable openSettings = () -> {
            settings = true;
            render();
        };
        name.setOnTouchListener((v, e) -> {
            if (e.getAction() == MotionEvent.ACTION_DOWN) ui.postDelayed(openSettings, 5000);
            else if (e.getAction() == MotionEvent.ACTION_UP || e.getAction() == MotionEvent.ACTION_CANCEL) ui.removeCallbacks(openSettings);
            return true;
        });
        root.addView(name);
        if (!prefs.onDuty()) {
            root.addView(muted("Hors service : la montre ne vibre pas."));
            Button on = button("Commencer le service", GREEN);
            on.setOnClickListener(v -> {
                prefs.onDuty(true);
                WatchService.start(this);
                render();
            });
            root.addView(on);
            return;
        }
        Calls calls = WatchService.latest;
        if (WatchService.lastError != null) root.addView(note(WatchService.lastError, AMBER));
        // Appel d'un collègue qui sonne (ex. le gérant) : tout en haut, en rouge, avec « Vu » pour arrêter la vibration.
        VoiceCall voice = VoiceCall.current;
        if (voice != null && !"ended".equals(voice.phase)) {
            String status = "active".equals(voice.phase)
                    ? "En ligne · " + ((System.currentTimeMillis() - voice.startedAt) / 1000 / 60) + " min"
                    : "Connexion…";
            root.addView(note("📞 " + voice.name + " · " + status, GREEN));
            Button hang = button("Raccrocher", RED);
            hang.setOnClickListener(v -> voice.hangUp());
            root.addView(hang);
        } else {
            if (voice != null && voice.error != null) {
                root.addView(note(voice.error, AMBER));
                VoiceCall.current = null;
            }
            String ringId = WatchService.ringId;
            String ringPeer = WatchService.ringPeer;
            if (ringId != null) {
                root.addView(note("📞 " + WatchService.ringName + " t'appelle", RED));
                if (ringPeer != null && !ringPeer.isEmpty()) {
                    Button pick = button("Décrocher", GREEN);
                    pick.setOnClickListener(v -> pickUp(ringId, ringPeer, WatchService.ringName));
                    root.addView(pick);
                } else {
                    root.addView(muted("Réponds sur l'appli Zedeka ou va le voir."));
                }
                if (!ringId.equals(WatchService.ringSeen)) {
                    Button seen = button("Vu", CARD);
                    seen.setOnClickListener(v -> {
                        WatchService.ringSeen = ringId;
                        getSystemService(android.app.NotificationManager.class).cancel(WatchService.RING_ID);
                        render();
                    });
                    root.addView(seen);
                }
            }
        }
        if (waiter == null || !calls.assigned) {
            root.addView(muted("Le gérant doit attribuer cette montre à un serveur (page Montres des serveurs)."));
        } else if (calls.list.isEmpty()) {
            root.addView(note("Aucun appel. Tout va bien ✓", GREEN));
        } else {
            long now = System.currentTimeMillis();
            for (Calls.Call c : calls.list) root.addView(card(c, now));
        }
        if (waiter != null && calls.assigned) renderTalkie();
        if (!ignoresBattery()) {
            Button bg = button("Autoriser en arrière-plan", CARD);
            bg.setOnClickListener(v -> askBackground());
            root.addView(bg);
        }
        Button off = button("Fin de service", CARD);
        off.setOnClickListener(v -> {
            prefs.onDuty(false);
            WatchService.stop(this);
            render();
        });
        root.addView(off);
    }

    // --- Talkie de l'équipe (src/teamVoice.ts) ---

    private Talkie.Recorder recorder;
    private final Runnable recTick = new Runnable() {
        @Override
        public void run() {
            if (recorder == null) return;
            if (recorder.elapsed() >= Talkie.MAX_MS) {
                finishRecording();
                return;
            }
            if (talkButton != null) talkButton.setText((recorder.elapsed() / 1000) + " s · relâchez");
            ui.postDelayed(this, 250);
        }
    };
    private Button talkButton;

    private void renderTalkie() {
        TextView head = text("Talkie", 16, true);
        head.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams hp = wide();
        hp.topMargin = dp(16);
        head.setLayoutParams(hp);
        root.addView(head);
        if (Talkie.contacts.isEmpty()) {
            root.addView(muted("Chargement des collègues…"));
            return;
        }
        // Messages reçus juste sous le titre « Talkie » (30 déc. 2026, retour de Rachade : il fallait défiler
        // jusqu'en bas pour les lire). Un nouveau message reçu fait défiler l'écran jusqu'à lui.
        View firstNote = null;
        int shown = 0;
        for (Talkie.Note n : Talkie.notes) {
            if (shown++ >= 3) break;
            View row = noteRow(n);
            if (firstNote == null) firstNote = row;
            root.addView(row);
        }
        Talkie.Note newest = Talkie.notes.isEmpty() ? null : Talkie.notes.get(0);
        if (newest != null && !newest.id.equals(lastNoteShown)) {
            boolean fresh = lastNoteShown != null || System.currentTimeMillis() - newest.at < 60_000;
            lastNoteShown = newest.id;
            if (fresh && !newest.mine && firstNote != null) {
                final View target0 = head;
                scroll.post(() -> scroll.smoothScrollTo(0, Math.max(0, target0.getTop() - dp(8))));
            }
        }

        Button target = button("Pour : " + Talkie.toName() + " ▸", CARD);
        target.setOnClickListener(v -> {
            Talkie.nextTarget();
            render();
        });
        root.addView(target);

        talkButton = button(recorder != null ? "Relâchez pour envoyer" : "🎙 Maintenir pour parler", recorder != null ? RED : GREEN);
        talkButton.setMinHeight(dp(64));
        talkButton.setOnTouchListener((v, e) -> {
            if (e.getAction() == MotionEvent.ACTION_DOWN) {
                startRecording();
                return true;
            }
            if (e.getAction() == MotionEvent.ACTION_UP || e.getAction() == MotionEvent.ACTION_CANCEL) {
                finishRecording();
                return true;
            }
            return false;
        });
        root.addView(talkButton);

        for (String q : Talkie.quick) {
            Button b = button(q, CARD);
            b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            b.setOnClickListener(v -> sendQuick(q));
            root.addView(b);
        }

    }

    private View noteRow(Talkie.Note n) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(12), dp(8), dp(12), dp(8));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(14));
        bg.setColor(CARD);
        box.setBackground(bg);
        LinearLayout.LayoutParams lp = wide();
        lp.topMargin = dp(6);
        box.setLayoutParams(lp);
        TextView who = text(n.mine ? "Vous → " + n.toName : n.fromName.split(" ")[0] + " → " + n.toName, 12, false);
        who.setTextColor(MUTED);
        box.addView(who);
        box.addView(text(n.text != null ? n.text : "Message vocal · " + Math.max(1, n.durationMs / 1000) + " s", 14, true));
        if (n.audio && Talkie.hasSpeaker(this)) {
            Button play = button("▶ Écouter", GREEN);
            play.setOnClickListener(v -> new Thread(() -> {
                try {
                    Talkie.play(this, n.id, null);
                } catch (Exception e) {
                    ui.post(() -> toast("Lecture impossible"));
                }
            }).start());
            box.addView(play);
        }
        return box;
    }

    private void startRecording() {
        if (recorder != null || busy) return;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, 2);
            return;
        }
        try {
            recorder = new Talkie.Recorder();
            if (talkButton != null) {
                GradientDrawable bg = new GradientDrawable();
                bg.setCornerRadius(dp(24));
                bg.setColor(RED);
                talkButton.setBackground(bg);
            }
            ui.post(recTick);
        } catch (Exception e) {
            recorder = null;
            toast("Micro indisponible sur cette montre");
        }
    }

    private void finishRecording() {
        Talkie.Recorder r = recorder;
        recorder = null;
        ui.removeCallbacks(recTick);
        if (r == null) return;
        byte[] wav = r.stop();
        render();
        if (wav == null) return;
        busy = true;
        new Thread(() -> {
            String error = null;
            try {
                Talkie.sendAudio(this, wav);
            } catch (Api.Failure f) {
                error = f.getMessage();
            } catch (Exception e) {
                error = e.getMessage() != null ? e.getMessage() : "Pas de connexion : réessayez";
            }
            final String err = error;
            ui.post(() -> {
                busy = false;
                toast(err != null ? err : "Envoyé à " + Talkie.toName());
                WatchService.start(this);
            });
        }).start();
    }

    private void sendQuick(String text) {
        if (busy) return;
        busy = true;
        new Thread(() -> {
            String error = null;
            try {
                Talkie.sendText(this, text);
            } catch (Api.Failure f) {
                error = f.getMessage();
            } catch (Exception e) {
                error = e.getMessage() != null ? e.getMessage() : "Pas de connexion : réessayez";
            }
            final String err = error;
            ui.post(() -> {
                busy = false;
                toast(err != null ? err : "Envoyé à " + Talkie.toName());
                WatchService.start(this);
            });
        }).start();
    }

    private View card(Calls.Call c, long now) {
        boolean open = "OPEN".equals(c.status);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(12), dp(10), dp(12), dp(10));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(16));
        bg.setColor(open ? (c.help ? AMBER : RED) : CARD);
        box.setBackground(bg);
        LinearLayout.LayoutParams lp = wide();
        lp.topMargin = dp(8);
        box.setLayoutParams(lp);

        TextView table = text("Table " + c.table, 22, true);
        box.addView(table);
        box.addView(text(c.label, 15, false));
        String meta = c.waited(now);
        if (c.help && c.waiterName != null) meta += " · renfort pour " + c.waiterName.split(" ")[0];
        if (!open && c.ackBy != null) meta = "En route · " + c.ackBy.split(" ")[0];
        TextView m = text(meta, 12, false);
        m.setTextColor(open ? Color.parseColor("#FBE3DF") : MUTED);
        box.addView(m);

        Button action = button(open ? "J'arrive" : "Fait", open ? Color.WHITE : GREEN);
        if (open) action.setTextColor(RED);
        action.setOnClickListener(v -> answer(c.id, open ? "ack" : "done"));
        box.addView(action);
        return box;
    }

    /** Décroche l'appel d'un collègue : vraie conversation à la voix (VoiceCall). */
    private void pickUp(String callId, String peer, String name) {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, 3);
            toast("Autorise le micro, puis décroche encore.");
            return;
        }
        WatchService.ringSeen = callId;
        getSystemService(android.app.NotificationManager.class).cancel(WatchService.RING_ID);
        VoiceCall.answer(this, callId, peer, name);
        render();
    }

    private void answer(String id, String what) {
        if (busy) return;
        busy = true;
        new Thread(() -> {
            String error = null;
            try {
                Api.post(this, "/calls/" + id + "/" + what, new JSONObject());
            } catch (Api.Failure f) {
                error = f.getMessage();
            } catch (Exception e) {
                error = "Pas de connexion : réessayez";
            }
            final String err = error;
            ui.post(() -> {
                busy = false;
                toast(err != null ? err : "ack".equals(what) ? "Le client voit que vous arrivez" : "Appel terminé");
                WatchService.start(this); // relecture immédiate
            });
        }).start();
    }

    // --- Arrière-plan : sans cette autorisation, la montre peut couper la connexion écran éteint ---

    private boolean ignoresBattery() {
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        return pm == null || pm.isIgnoringBatteryOptimizations(getPackageName());
    }

    private void askBackground() {
        if (ignoresBattery()) return;
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
        } catch (Exception e) {
            toast("Réglages > Applis > Zedeka Service > Batterie : sans restriction");
        }
    }

    // --- Petits composants ---

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private LinearLayout.LayoutParams wide() {
        return new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    }

    private TextView text(String s, int sp, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(Color.WHITE);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private TextView title(String s) {
        TextView t = text(s, 18, true);
        t.setGravity(Gravity.CENTER);
        t.setLayoutParams(wide());
        return t;
    }

    private TextView muted(String s) {
        TextView t = text(s, 13, false);
        t.setTextColor(MUTED);
        t.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lp = wide();
        lp.topMargin = dp(4);
        t.setLayoutParams(lp);
        return t;
    }

    private TextView note(String s, int color) {
        TextView t = muted(s);
        t.setTextColor(color == GREEN ? Color.parseColor("#7FD9A8") : Color.parseColor("#FFC66B"));
        t.setPadding(0, dp(8), 0, dp(4));
        return t;
    }

    private Button button(String label, int color) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        b.setTextColor(Color.WHITE);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(24));
        bg.setColor(color);
        b.setBackground(bg);
        b.setMinHeight(dp(44));
        LinearLayout.LayoutParams lp = wide();
        lp.topMargin = dp(8);
        b.setLayoutParams(lp);
        return b;
    }

    private void toast(String s) {
        Toast.makeText(this, s, Toast.LENGTH_SHORT).show();
    }
}
