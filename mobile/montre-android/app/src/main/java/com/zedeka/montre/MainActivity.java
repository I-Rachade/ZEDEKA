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

import java.util.ArrayList;
import java.util.List;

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
        applyScreen();
        if (asleep) wakeUp(); // l'écran s'est rallumé : retour à l'écran normal
        ui.post(clock);
        if (prefs.paired()) Kiosk.enter(this, prefs);
    }

    /**
     * Captures d'écran automatiques (workflow « Montre : captures d'écran », APK de debug seulement) :
     * am start … --ei page N ouvre directement une page (5 = bilan du service). Sans effet dans l'APK de production.
     */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        boolean debug = (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (!debug || intent == null || !intent.hasExtra("page")) return;
        int p = intent.getIntExtra("page", PAGE_HOME);
        settings = false;
        if (p == PAGE_SUMMARY) endService();
        else go(p);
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
        ui.removeCallbacks(idle);
        super.onPause();
    }

    private void render() {
        // Pendant un enregistrement, l'écran ne bouge pas (le bouton « Parler » doit rester sous le doigt).
        if (recorder != null || exitPrompt) return;
        root.removeAllViews();
        root.setPadding(dp(18), dp(26), dp(18), dp(40));
        // L'accueil pose son anneau de batterie et centre tout ; les autres pages repartent du haut.
        root.setBackground(null);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        scroll.setVerticalScrollBarEnabled(true);
        if (asleep) {
            boolean urgent = WatchService.ringId != null && !WatchService.ringId.equals(WatchService.ringSeen);
            for (Calls.Call c : WatchService.latest.list) if ("OPEN".equals(c.status)) urgent = true;
            if (urgent) {
                wakeUp();
                return;
            }
            renderAsleep();
            return;
        }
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
                prefs.watch(r.optString("watchName"), r.optInt("watchNumber", 0));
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

    /** Adresse du réseau local : 10.x, 172.16-31.x, 192.168.x, 127.x, localhost ou nom en .local. */
    static boolean isLocalAddress(String url) {
        String host = android.net.Uri.parse(url).getHost();
        if (host == null) return false;
        host = host.toLowerCase(java.util.Locale.ROOT);
        return host.equals("localhost") || host.endsWith(".local") || host.startsWith("10.") || host.startsWith("127.")
            || host.startsWith("192.168.") || host.matches("172\\.(1[6-9]|2\\d|3[01])\\..*");
    }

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
            // http (non chiffré) seulement vers un serveur local du restaurant : ailleurs, les appels passeraient en clair.
            if (s.startsWith("http://") && !isLocalAddress(s)) {
                toast("http:// seulement pour un serveur local (ex. 192.168.1.10). Sinon : https://");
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
            // Réveil au poignet (2 janv. 2027, demande de Rachade) : réglage système de la montre, qu'une appli ne peut
            // pas changer elle-même. Le bouton ouvre les paramètres de la montre (le kiosque est levé le temps du
            // réglage, il revient au retour dans Zedeka). Les appels rallument l'écran et vibrent quand même.
            Button tilt = button("Réveil au poignet", CARD);
            tilt.setOnClickListener(v -> openWatchSettings());
            root.addView(tilt);
            root.addView(muted("Paramètres > Gestes : couper « Réveil par inclinaison ». Les appels allument toujours l'écran."));
            // Démarrage avec la montre : déjà acquis si Zedeka est propriétaire (kiosque complet) ou écran d'accueil.
            if (prefs.kiosk() && !Kiosk.owner(this)) {
                if (Kiosk.isHome(this)) {
                    root.addView(muted("✓ Zedeka s'ouvre au démarrage de la montre"));
                } else {
                    Button boot = button("Ouvrir Zedeka au démarrage", CARD);
                    boot.setOnClickListener(v -> Kiosk.chooseHome(this));
                    root.addView(boot);
                    root.addView(muted("Choisir « Zedeka Service » comme écran d'accueil, puis « Toujours »."));
                }
            }
        }
    }

    /** Ouvre les paramètres de la montre (gestes, écran) ; le kiosque reprend au retour dans Zedeka (onResume). */
    private void openWatchSettings() {
        if (Kiosk.locked(this)) {
            try { stopLockTask(); } catch (RuntimeException ignored) { }
        }
        String[] actions = {"android.settings.GESTURE_SETTINGS", Settings.ACTION_DISPLAY_SETTINGS, Settings.ACTION_SETTINGS};
        for (String action : actions) {
            try {
                startActivity(new Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return;
            } catch (RuntimeException ignored) { }
        }
        toast("Ouvrir Paramètres sur la montre");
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

    // --- Écrans du style A (30 déc. 2026, choix de Rachade) : l'heure en grand ---
    // Trois pages qu'on fait glisser : Talkie (0) · Accueil (1) · Appeler (2). Page 3 : tous les appels.
    // Un appel d'un collègue ou une conversation prend tout l'écran, quelle que soit la page.

    static final int PAGE_TALKIE = 0, PAGE_HOME = 1, PAGE_PHONE = 2, PAGE_LIST = 3, PAGE_SETTINGS = 4, PAGE_SUMMARY = 5;

    /** Veille demandée par la pastille 🌙 : écran presque noir, l'heure en gris, jusqu'à une touche ou un appel. */
    private boolean asleep = false;

    private void sleepNow() {
        android.app.admin.DevicePolicyManager dpm = getSystemService(android.app.admin.DevicePolicyManager.class);
        if (dpm != null && dpm.isAdminActive(Kiosk.admin(this))) {
            try {
                dpm.lockNow(); // vraie veille : l'écran s'éteint tout de suite
                return;
            } catch (SecurityException ignored) {
                // pas le droit : veille de l'appli ci-dessous
            }
        }
        asleep = true;
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.screenBrightness = 0.01f;
        getWindow().setAttributes(lp);
        render();
    }

    private void wakeUp() {
        asleep = false;
        ui.removeCallbacks(idle);
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
        getWindow().setAttributes(lp);
        applyScreen();
        render();
    }

    private void renderAsleep() {
        root.setPadding(dp(18), dp(70), dp(18), dp(40));
        android.widget.TextClock clock = new android.widget.TextClock(this);
        clock.setFormat24Hour("HH:mm");
        clock.setFormat12Hour("HH:mm");
        clock.setTextColor(Color.parseColor("#7A7A7A"));
        clock.setTextSize(TypedValue.COMPLEX_UNIT_SP, 44);
        clock.setGravity(Gravity.CENTER);
        clock.setLayoutParams(wide());
        root.addView(clock);
        TextView t = muted("Zedeka · en service");
        t.setTextColor(Color.parseColor("#6A6A6A"));
        root.addView(t);
    }

    /** Bilan du service (30 déc. 2026, choix de Rachade) : appels répondus aujourd'hui et temps moyen de réponse. */
    private JSONObject summary = null;

    private void endService() {
        summary = null;
        page = PAGE_SUMMARY;
        render();
        new Thread(() -> {
            JSONObject s;
            try {
                s = Api.get(this, "/summary");
            } catch (Exception e) {
                s = new JSONObject();
            }
            final JSONObject got = s;
            ui.post(() -> {
                summary = got;
                render();
            });
        }).start();
    }

    private void renderSummary() {
        renderClock(false);
        String waiter = prefs.waiter();
        // Montre numérotée : pas de prénom à l'écran (2 janvier 2027).
        TextView head = text("Bravo" + (waiter != null && prefs.watchNumber() == 0 ? " " + waiter.split(" ")[0] : "") + " !", 18, true);
        head.setGravity(Gravity.CENTER);
        head.setLayoutParams(wide());
        root.addView(head);
        if (summary == null) {
            root.addView(muted("Calcul du bilan…"));
        } else if (!summary.has("answered")) {
            root.addView(muted("Bilan indisponible (pas de connexion)."));
        } else {
            int answered = summary.optInt("answered", 0);
            root.addView(note(answered + (answered > 1 ? " appels répondus aujourd'hui" : " appel répondu aujourd'hui"), GREEN));
            if (!summary.isNull("avgResponseSec")) {
                int sec = summary.optInt("avgResponseSec");
                root.addView(muted("Réponse moyenne : " + (sec < 60 ? sec + " s" : (sec / 60) + " min " + String.format(java.util.Locale.FRENCH, "%02d", sec % 60) + " s")));
            }
        }
        Button done = button("Terminer le service", GREEN);
        done.setOnClickListener(v -> {
            prefs.onDuty(false);
            WatchService.stop(this);
            page = PAGE_HOME;
            render();
        });
        root.addView(done);
        Button back = button("Continuer le service", CARD);
        back.setOnClickListener(v -> go(PAGE_HOME));
        root.addView(back);
    }

    /** Réglage « Écran » : toujours allumé, ou veille (l'écran s'éteint comme d'habitude ; un appel le rallume). */
    private void applyScreen() {
        // L'appli garde l'écran allumé ; avec un délai, elle le met en veille elle-même (idle ci-dessous).
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        bumpIdle();
    }

    /** Veille après le délai choisi sans toucher l'écran (réglage « Écran s'éteint après »). */
    private final Runnable idle = () -> {
        if (asleep || prefs.screenDelay() <= 0) return;
        boolean open = false;
        for (Calls.Call c : WatchService.latest.list) if ("OPEN".equals(c.status)) open = true;
        // Pas de veille pendant un appel de table en attente, un enregistrement ou un appel d'un collègue.
        if (open || this.recorder != null || busyScreen()) bumpIdle();
        else sleepNow();
    };

    private void bumpIdle() {
        ui.removeCallbacks(idle);
        int d = prefs.screenDelay();
        if (d > 0 && !asleep) ui.postDelayed(idle, d * 1000L);
    }

    /** Réglages du serveur (30 déc. 2026, demande de Rachade : pouvoir mettre la montre en veille). */
    private void renderSettingsPage() {
        renderClock(false);
        TextView head = text("Réglages", 16, true);
        head.setGravity(Gravity.CENTER);
        head.setLayoutParams(wide());
        root.addView(head);
        int delay = prefs.screenDelay();
        root.addView(muted("Écran s'éteint après"));
        Button always = button((delay == 0 ? "● " : "○ ") + "Jamais (toujours allumé)", delay == 0 ? GREEN : CARD);
        always.setOnClickListener(v -> {
            prefs.screenDelay(0);
            applyScreen();
            render();
        });
        root.addView(always);
        LinearLayout delays = row();
        for (int sec : new int[] {15, 30, 60}) {
            Button b = button(sec == 60 ? "1 min" : sec + " s", delay == sec ? GREEN : CARD);
            b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
            lp.leftMargin = dp(2);
            lp.rightMargin = dp(2);
            b.setLayoutParams(lp);
            b.setOnClickListener(v -> {
                prefs.screenDelay(sec);
                applyScreen();
                render();
            });
            delays.addView(b);
        }
        root.addView(delays);
        root.addView(muted(delay == 0
                ? "L'écran reste allumé pendant le service. La batterie dure moins longtemps."
                : "Sans toucher l'écran, il s'éteint. Un appel de table ou d'un collègue le rallume et fait vibrer la montre."));
        // Déplacé de l'accueil (1er janvier 2027) : l'accueil tient sur un écran.
        if (!ignoresBattery()) {
            Button bgb = button("Autoriser en arrière-plan", CARD);
            bgb.setOnClickListener(v -> askBackground());
            root.addView(bgb);
        }
        Button back = button("Retour", CARD);
        back.setOnClickListener(v -> go(PAGE_PHONE));
        LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) back.getLayoutParams();
        lp.topMargin = dp(16);
        root.addView(back);
    }
    private int page = PAGE_HOME;
    private float downX, downY;
    /** Collègues à appeler (/voice/calls/contacts) : clé et nom. */
    private volatile List<String[]> phoneBook = new ArrayList<>();
    private long phoneBookAt = 0;
    private final Runnable callTick = new Runnable() {
        @Override
        public void run() {
            VoiceCall v = VoiceCall.current;
            if (v == null || "ended".equals(v.phase)) return;
            render();
            ui.postDelayed(this, 1000);
        }
    };

    /** Glisser à gauche ou à droite change de page (le défilement vertical reste libre). */
    @Override
    public boolean dispatchTouchEvent(MotionEvent e) {
        if (asleep) {
            if (e.getAction() == MotionEvent.ACTION_DOWN) wakeUp();
            return true;
        }
        if (e.getAction() == MotionEvent.ACTION_DOWN) {
            bumpIdle();
            downX = e.getX();
            downY = e.getY();
        } else if (e.getAction() == MotionEvent.ACTION_UP && recorder == null && !settings && !exitPrompt && prefs.paired()) {
            float dx = e.getX() - downX, dy = e.getY() - downY;
            if (Math.abs(dx) > dp(60) && Math.abs(dx) > 2 * Math.abs(dy) && !busyScreen()) {
                if (page >= PAGE_LIST) page = PAGE_HOME;
                else page = Math.max(PAGE_TALKIE, Math.min(PAGE_PHONE, page + (dx < 0 ? 1 : -1)));
                MotionEvent cancel = MotionEvent.obtain(e);
                cancel.setAction(MotionEvent.ACTION_CANCEL);
                super.dispatchTouchEvent(cancel);
                cancel.recycle();
                render();
                scroll.scrollTo(0, 0);
                return true;
            }
        }
        return super.dispatchTouchEvent(e);
    }

    /** Appel d'un collègue ou conversation : l'écran ne change pas de page. */
    private boolean busyScreen() {
        VoiceCall v = VoiceCall.current;
        return (v != null && !"ended".equals(v.phase)) || (WatchService.ringId != null && !WatchService.ringId.equals(WatchService.ringSeen));
    }

    private void go(int p) {
        page = p;
        render();
        scroll.scrollTo(0, 0);
    }

    private void renderCalls() {
        String waiter = prefs.waiter();
        if (!prefs.onDuty()) {
            renderClock(true);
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
        VoiceCall voice = VoiceCall.current;
        if (voice != null && !"ended".equals(voice.phase)) {
            renderInCall(voice);
            return;
        }
        if (voice != null && voice.error != null) {
            String err = voice.error;
            VoiceCall.current = null;
            toast(err);
        }
        String ringId = WatchService.ringId;
        if (ringId != null && !ringId.equals(WatchService.ringSeen)) {
            renderIncoming(ringId);
            return;
        }
        if (page == PAGE_TALKIE) renderTalkiePage(waiter);
        else if (page == PAGE_PHONE) renderPhonePage();
        else if (page == PAGE_LIST) renderListPage(waiter);
        else if (page == PAGE_SETTINGS) renderSettingsPage();
        else if (page == PAGE_SUMMARY) renderSummary();
        else renderHome(waiter);
    }

    /** L'heure (grande sur l'accueil, petite ailleurs), mise à jour toute seule. */
    private void renderClock(boolean big) {
        renderClock(big ? 40 : 15);
    }

    private void renderClock(int sp) {
        android.widget.TextClock clock = new android.widget.TextClock(this);
        clock.setFormat24Hour("HH:mm");
        clock.setFormat12Hour("HH:mm");
        clock.setTextColor(Color.WHITE);
        clock.setTypeface(Typeface.DEFAULT_BOLD);
        clock.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        clock.setGravity(Gravity.CENTER);
        clock.setIncludeFontPadding(false);
        clock.setLayoutParams(wide());
        root.addView(clock);
    }

    /** Date et numéro de la montre ; le gérant maintient 5 s ici pour ouvrir les réglages (sortie du kiosque). */
    private void renderWho(String waiter, String extra) {
        String day = new java.text.SimpleDateFormat("EEE d MMM", java.util.Locale.FRENCH).format(new java.util.Date());
        String who = prefs.who();
        TextView line = muted(day + " · " + who + (extra != null ? " · " + extra : ""));
        Runnable openSettings = () -> {
            settings = true;
            render();
        };
        line.setOnTouchListener((v, e) -> {
            if (e.getAction() == MotionEvent.ACTION_DOWN) ui.postDelayed(openSettings, 5000);
            else if (e.getAction() == MotionEvent.ACTION_UP || e.getAction() == MotionEvent.ACTION_CANCEL) ui.removeCallbacks(openSettings);
            return true;
        });
        root.addView(line);
    }

    /**
     * Accueil (design A, 1er janvier 2027, choix de Rachade) : tout tient sur un écran, sans défilement.
     * Anneau de batterie autour du cadran, date et prénom, l'heure, le %, l'état des appels, trois boutons ronds
     * (Talkie, Veille, Appeler). Les pages Talkie, Appeler et Tous les appels gardent le défilement.
     * Budget d'environ 190 dp de haut (Pixel Watch) : ne rien ajouter ici sans retirer autre chose.
     */
    private void renderHome(String waiter) {
        Calls calls = WatchService.latest;
        List<Calls.Call> open = new ArrayList<>();
        for (Calls.Call c : calls.list) if ("OPEN".equals(c.status)) open.add(c);
        boolean ready = waiter != null && calls.assigned;
        boolean ringing = ready && !open.isEmpty();
        int level = Api.battery(this);
        boolean charging = Api.charging(this);
        boolean low = level >= 0 && level < 20 && !charging;
        int batteryColor = charging ? Color.parseColor("#3DDC84") : low ? Color.parseColor("#FFB020") : Color.parseColor("#7FD3A6");
        root.setGravity(Gravity.CENTER);
        root.setPadding(dp(24), dp(14), dp(24), dp(12));
        scroll.setVerticalScrollBarEnabled(false);
        if (level >= 0) root.setBackground(new BatteryRing(level, batteryColor, dp(4)));
        String battery = level < 0 ? null : (charging ? "⚡ " : "") + level + " %";

        // Une table appelle : le % monte sur la ligne du prénom pour laisser la place au gros bouton.
        renderWho(waiter, ringing ? battery : null);
        styleCompact(root.getChildAt(root.getChildCount() - 1), 12, 0);
        renderClock(ringing ? 30 : 38);
        if (!ringing && battery != null) {
            TextView b = text(battery + (low ? " · à charger" : ""), 12, true);
            b.setTextColor(batteryColor);
            b.setGravity(Gravity.CENTER);
            b.setLayoutParams(wide());
            root.addView(b);
        }

        // État : erreur, montre pas attribuée, appel à prendre, ou tout va bien.
        if (WatchService.lastError != null) {
            TextView e = note(WatchService.lastError, AMBER);
            e.setMaxLines(2);
            styleCompact(e, 12, 4);
            root.addView(e);
        } else if (!ready) {
            TextView m = muted("Le gérant doit attribuer cette montre à un serveur.");
            m.setMaxLines(2);
            styleCompact(m, 12, 4);
            root.addView(m);
        } else if (ringing) {
            // L'appel qui attend depuis le plus longtemps : une touche = « J'arrive ». Réponses rapides dans « Tous les appels ».
            Calls.Call first = open.get(0);
            for (Calls.Call c : open) if (c.waitingSince < first.waitingSince) first = c;
            long min = Math.max(0, (System.currentTimeMillis() - first.waitingSince) / 60_000);
            String id = first.id;
            // 2e ligne : le motif (Appel serveur, Addition, Plat prêt à servir…) ou le collègue aidé (renfort, en orange).
            String why = first.help && first.waiterName != null ? "Renfort pour " + first.waiterName.split(" ")[0] : first.label;
            root.addView(chip("Table " + first.table + " · " + (min < 1 ? "à l'instant" : min + " min") + "\n" + why, first.help ? AMBER : RED, Color.WHITE, 15, () -> answer(id, "ack")));
        } else if (calls.list.isEmpty()) {
            root.addView(chip("✓ Aucun appel", Color.parseColor("#0F2A1E"), Color.parseColor("#7FD3A6"), 13, null));
        } else {
            root.addView(chip("En route vers " + calls.list.size() + (calls.list.size() > 1 ? " tables" : " table"), Color.parseColor("#0F2A1E"), Color.parseColor("#7FD3A6"), 13, () -> go(PAGE_LIST)));
        }

        // Trois boutons ronds : Talkie (orange avec le nombre de messages reçus), Veille, Appeler (ou tous les appels).
        LinearLayout buttons = row();
        ((LinearLayout.LayoutParams) buttons.getLayoutParams()).topMargin = dp(6);
        int unread = 0;
        long since = System.currentTimeMillis() - 10 * 60_000;
        for (Talkie.Note n : Talkie.notes) if (!n.mine && n.at > since) unread++;
        int amber = Color.parseColor("#FFB020");
        if (ready) buttons.addView(iconButton(unread > 0 ? String.valueOf(unread) : "🎙", unread > 0 ? amber : Color.WHITE, () -> go(PAGE_TALKIE)));
        buttons.addView(iconButton("☾", amber, this::sleepNow));
        if (ready) {
            if (calls.list.size() > 1) buttons.addView(iconButton(String.valueOf(calls.list.size()), Color.WHITE, () -> go(PAGE_LIST)));
            else buttons.addView(iconButton("📞", Color.WHITE, () -> go(PAGE_PHONE)));
        }
        root.addView(buttons);
        LinearLayout d = dots(PAGE_HOME);
        ((LinearLayout.LayoutParams) d.getLayoutParams()).topMargin = dp(6);
        root.addView(d);
    }

    /** Texte resserré de l'accueil : taille et marge du haut, sans marge intérieure. */
    private void styleCompact(View v, int sp, int topDp) {
        if (v instanceof TextView) {
            TextView t = (TextView) v;
            t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
            t.setPadding(0, 0, 0, 0);
            t.setIncludeFontPadding(false);
        }
        if (v.getLayoutParams() instanceof LinearLayout.LayoutParams) ((LinearLayout.LayoutParams) v.getLayoutParams()).topMargin = dp(topDp);
    }

    /** Bandeau arrondi de l'accueil (état des appels), touchable si onTap n'est pas nul. */
    private TextView chip(String label, int bgColor, int textColor, int sp, Runnable onTap) {
        TextView t = text(label, sp, true);
        t.setTextColor(textColor);
        t.setGravity(Gravity.CENTER);
        t.setIncludeFontPadding(false);
        t.setPadding(dp(8), dp(7), dp(8), dp(7));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(18));
        bg.setColor(bgColor);
        t.setBackground(bg);
        LinearLayout.LayoutParams lp = wide();
        lp.topMargin = dp(6);
        t.setLayoutParams(lp);
        if (onTap != null) t.setOnClickListener(v -> onTap.run());
        return t;
    }

    /** Bouton rond de 38 dp de l'accueil. */
    private TextView iconButton(String label, int textColor, Runnable onTap) {
        TextView t = text(label, 16, true);
        t.setTextColor(textColor);
        t.setGravity(Gravity.CENTER);
        t.setIncludeFontPadding(false);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(CARD);
        t.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(38), dp(38));
        lp.leftMargin = dp(5);
        lp.rightMargin = dp(5);
        t.setLayoutParams(lp);
        t.setOnClickListener(v -> onTap.run());
        return t;
    }

    private void renderListPage(String waiter) {
        // Écran rond : marges plus larges sur les côtés, la première carte reste entière.
        root.setPadding(dp(26), dp(22), dp(26), dp(48));
        renderClock(false);
        Calls calls = WatchService.latest;
        if (calls.list.isEmpty()) root.addView(note("✓ Aucun appel", GREEN));
        long now = System.currentTimeMillis();
        for (Calls.Call c : calls.list) root.addView(card(c, now));
        Button back = button("Retour", CARD);
        back.setOnClickListener(v -> go(PAGE_HOME));
        root.addView(back);
    }

    private void renderTalkiePage(String waiter) {
        renderClock(false);
        Calls calls = WatchService.latest;
        if (waiter != null && calls.assigned) renderTalkie();
        else root.addView(muted("Le talkie marche quand la montre est attribuée à un serveur."));
        root.addView(dots(PAGE_TALKIE));
    }

    private void renderPhonePage() {
        renderClock(false);
        TextView head = text("Appeler", 16, true);
        head.setGravity(Gravity.CENTER);
        head.setLayoutParams(wide());
        root.addView(head);
        if (System.currentTimeMillis() - phoneBookAt > 60_000) loadPhoneBook();
        List<String[]> book = phoneBook;
        if (book.isEmpty()) root.addView(muted("Chargement des collègues…"));
        for (String[] c : book) {
            Button b = button("📞 " + c[1], CARD);
            b.setOnClickListener(v -> callColleague(c[0], c[1]));
            root.addView(b);
        }
        Button prefsBtn = button("⚙ Réglages", CARD);
        prefsBtn.setOnClickListener(v -> go(PAGE_SETTINGS));
        LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) prefsBtn.getLayoutParams();
        lp.topMargin = dp(20);
        root.addView(prefsBtn);
        Button off = button("Fin de service", CARD);
        off.setOnClickListener(v -> endService());
        root.addView(off);
        root.addView(dots(PAGE_PHONE));
    }

    private void loadPhoneBook() {
        phoneBookAt = System.currentTimeMillis();
        new Thread(() -> {
            try {
                org.json.JSONArray a = Api.array(this, "/voice/calls/contacts");
                List<String[]> list = new ArrayList<>();
                for (int i = 0; i < a.length(); i++) {
                    JSONObject o = a.getJSONObject(i);
                    list.add(new String[] {o.getString("key"), o.optString("name", "Collègue")});
                }
                phoneBook = list;
                ui.post(this::render);
            } catch (Exception e) {
                phoneBookAt = 0;
            }
        }).start();
    }

    private boolean micReady() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) return true;
        requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, 3);
        toast("Autorise le micro, puis réessaie.");
        return false;
    }

    private void callColleague(String key, String name) {
        if (!micReady()) return;
        VoiceCall.call(this, key, name);
        ui.post(callTick);
        render();
    }

    /** Un collègue appelle : plein écran, vert pour décrocher, rouge pour refuser. */
    private void renderIncoming(String ringId) {
        root.setPadding(dp(18), dp(40), dp(18), dp(40));
        renderClock(false);
        TextView kind = muted("APPEL");
        kind.setTextColor(Color.parseColor("#7FD3A6"));
        root.addView(kind);
        TextView who = text(WatchService.ringName != null ? WatchService.ringName : "Un collègue", 28, true);
        who.setGravity(Gravity.CENTER);
        who.setLayoutParams(wide());
        root.addView(who);
        root.addView(muted("t'appelle…"));
        String peer = WatchService.ringPeer;
        LinearLayout pair = row();
        pair.addView(roundButton("✕", RED, () -> declineRing(ringId, peer)));
        if (peer != null && !peer.isEmpty()) pair.addView(roundButton("📞", GREEN, () -> pickUp(ringId, peer, WatchService.ringName)));
        root.addView(pair);
    }

    private void declineRing(String ringId, String peer) {
        WatchService.ringSeen = ringId;
        getSystemService(android.app.NotificationManager.class).cancel(WatchService.RING_ID);
        render();
        if (peer == null || peer.isEmpty()) return;
        new Thread(() -> {
            try {
                Api.post(this, "/voice/calls/with/" + java.net.URLEncoder.encode(peer, "UTF-8") + "/" + ringId + "/end", new JSONObject().put("reason", "DECLINED"));
            } catch (Exception ignored) {
                // L'appel s'arrêtera tout seul.
            }
        }).start();
    }

    /** Conversation (ou appel sortant qui sonne) : nom, temps, Muet et Raccrocher. */
    private void renderInCall(VoiceCall voice) {
        renderClock(false);
        TextView who = text(voice.name, 26, true);
        who.setGravity(Gravity.CENTER);
        who.setLayoutParams(wide());
        root.addView(who);
        String status;
        if ("ringing".equals(voice.phase)) status = "Ça sonne…";
        else if ("active".equals(voice.phase)) {
            long s = (System.currentTimeMillis() - voice.startedAt) / 1000;
            status = "En ligne · " + (s / 60) + ":" + String.format(java.util.Locale.FRENCH, "%02d", s % 60);
        } else status = "Connexion…";
        root.addView(note(status, GREEN));
        LinearLayout pair = row();
        pair.addView(roundButton(voice.muted ? "🔇" : "🎙", voice.muted ? AMBER : CARD, voice::toggleMute));
        pair.addView(roundButton("✆", RED, voice::hangUp));
        root.addView(pair);
        root.addView(muted("Muet · Raccrocher"));
        ui.removeCallbacks(callTick);
        ui.postDelayed(callTick, 1000);
    }

    private LinearLayout row() {
        LinearLayout r = new LinearLayout(this);
        r.setOrientation(LinearLayout.HORIZONTAL);
        r.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lp = wide();
        lp.topMargin = dp(10);
        r.setLayoutParams(lp);
        return r;
    }

    private TextView pill(String label, int color, Runnable onTap) {
        TextView t = text(label, 12, false);
        t.setTextColor(color);
        t.setPadding(dp(10), dp(5), dp(10), dp(5));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(14));
        bg.setColor(CARD);
        t.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.leftMargin = dp(3);
        lp.rightMargin = dp(3);
        t.setLayoutParams(lp);
        t.setOnClickListener(v -> onTap.run());
        return t;
    }

    private TextView roundButton(String label, int color, Runnable onTap) {
        TextView t = text(label, 22, true);
        t.setGravity(Gravity.CENTER);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(color);
        t.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(56), dp(56));
        lp.leftMargin = dp(14);
        lp.rightMargin = dp(14);
        t.setLayoutParams(lp);
        t.setOnClickListener(v -> onTap.run());
        return t;
    }

    private LinearLayout quickReplies(Calls.Call c) {
        LinearLayout r = row();
        r.addView(quickPill(pill("Dans 2 min", Color.WHITE, () -> ackIn(c.id, 2))));
        if (!c.help) r.addView(quickPill(pill("Un collègue", Color.WHITE, () -> answer(c.id, "help"))));
        return r;
    }

    /** Réponse rapide : moitié de la ligne, texte centré sur une ligne, pour tenir dans la carte de l'écran rond. */
    private TextView quickPill(TextView t) {
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        t.setSingleLine(true);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(4), dp(6), dp(4), dp(6));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        lp.leftMargin = dp(2);
        lp.rightMargin = dp(2);
        t.setLayoutParams(lp);
        return t;
    }

    /** Points en bas : quelle page parmi Talkie · Accueil · Appeler. */
    private LinearLayout dots(int active) {
        LinearLayout r = row();
        for (int i = 0; i < 3; i++) {
            View d = new View(this);
            GradientDrawable bg = new GradientDrawable();
            bg.setCornerRadius(dp(3));
            bg.setColor(i == active ? Color.WHITE : Color.parseColor("#4A5650"));
            d.setBackground(bg);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(i == active ? 14 : 6), dp(6));
            lp.leftMargin = dp(3);
            lp.rightMargin = dp(3);
            d.setLayoutParams(lp);
            final int target = i;
            d.setOnClickListener(v -> go(target));
            r.addView(d);
        }
        return r;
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

    /**
     * Carte d'un appel (page « Tous les appels »), resserrée pour l'écran rond (1er janvier 2027) : la première carte
     * tient entière à l'écran, boutons compris. Ligne 1 : table et attente ; ligne 2 : motif, renfort ou « En route ».
     */
    private View card(Calls.Call c, long now) {
        boolean open = "OPEN".equals(c.status);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        box.setPadding(dp(10), dp(8), dp(10), dp(8));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(16));
        bg.setColor(open ? (c.help ? AMBER : RED) : CARD);
        box.setBackground(bg);
        LinearLayout.LayoutParams lp = wide();
        lp.topMargin = dp(8);
        box.setLayoutParams(lp);

        long min = Math.max(0, (now - c.waitingSince) / 60_000);
        TextView table = text("Table " + c.table + " · " + (min < 1 ? "à l'instant" : min + " min"), 17, true);
        table.setGravity(Gravity.CENTER);
        box.addView(table, wide());
        String meta = c.label;
        if (c.help && c.waiterName != null) meta += " · renfort pour " + c.waiterName.split(" ")[0];
        if (!open && c.ackBy != null) meta = "En route · " + c.ackBy.split(" ")[0];
        TextView m = text(meta, 12, false);
        m.setGravity(Gravity.CENTER);
        m.setTextColor(open ? Color.parseColor("#FBE3DF") : MUTED);
        box.addView(m, wide());

        Button action = button(open ? "J'arrive" : "Fait", open ? Color.WHITE : GREEN);
        if (open) action.setTextColor(RED);
        action.setMinHeight(dp(38));
        action.setMinimumHeight(dp(38));
        action.setPadding(0, 0, 0, 0);
        ((LinearLayout.LayoutParams) action.getLayoutParams()).topMargin = dp(6);
        action.setOnClickListener(v -> answer(c.id, open ? "ack" : "done"));
        box.addView(action);
        // Réponses rapides (30 déc. 2026, choix de Rachade) : « Dans 2 min » ou « Un collègue » (renfort tout de suite).
        if (open) {
            LinearLayout quick = quickReplies(c);
            ((LinearLayout.LayoutParams) quick.getLayoutParams()).topMargin = dp(6);
            box.addView(quick);
        }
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
        ui.post(callTick);
        render();
    }

    private void answer(String id, String what) {
        answer(id, what, new JSONObject());
    }

    /** « Dans 2 min » : J'arrive avec un délai que le client voit. */
    private void ackIn(String id, int minutes) {
        try {
            answer(id, "ack", new JSONObject().put("etaMin", minutes));
        } catch (Exception ignored) {
            answer(id, "ack");
        }
    }

    private void answer(String id, String what, JSONObject body) {
        if (busy) return;
        busy = true;
        new Thread(() -> {
            String error = null;
            try {
                Api.post(this, "/calls/" + id + "/" + what, body);
            } catch (Api.Failure f) {
                error = f.getMessage();
            } catch (Exception e) {
                error = "Pas de connexion : réessayez";
            }
            final String err = error;
            ui.post(() -> {
                busy = false;
                toast(err != null ? err : "ack".equals(what) ? "Le client voit que vous arrivez" : "help".equals(what) ? "Tes collègues sont prévenus" : "Appel terminé");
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
