package com.zedeka.ecran;

import android.app.ActivityManager;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.EditText;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AlertDialog;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;

// Zedeka Écran : une seule appli pour tous les écrans muraux (écran du bureau, écran technique, et ceux à venir).
// Au premier lancement on choisit l'écran ; l'appli s'en souvient et rouvre ensuite cet écran, en plein écran.
//
// Mode kiosque :
//  - toujours : plein écran (barres système cachées), écran jamais en veille, son sans toucher l'écran, le bouton
//    Retour ne sort pas de l'écran ; l'appli peut être choisie comme « appli d'accueil » (touche Accueil = l'écran).
//  - si l'appli est propriétaire de l'appareil (une commande adb, voir mobile/README.md) : verrou complet
//    (épinglage sans sortie possible, barre d'état bloquée, rouverte seule au démarrage).
// Menu caché (code de sortie) : 5 touches rapides dans le coin en haut à gauche, ou 5 appuis sur Retour.
public class MainActivity extends BridgeActivity {
    private static final int TOUCHES_MENU = 5;
    private static final long DELAI_MENU_MS = 4000;

    private final List<Long> touches = new ArrayList<>();
    private boolean kiosqueEnPause = false;
    private boolean menuOuvert = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(EcranPlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        pleinEcran();

        WebView wv = getBridge().getWebView();
        // La sonnerie des nouvelles commandes et la fanfare jouent sans qu'on ait touché l'écran.
        wv.getSettings().setMediaPlaybackRequiresUserGesture(false);

        // Retour ne quitte jamais l'écran ; 5 appuis rapides ouvrent le menu (télécommande de télé).
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                compterTouche();
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        pleinEcran();
        if (!kiosqueEnPause) verrouiller();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) pleinEcran();
    }

    private void pleinEcran() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.hide(WindowInsetsCompat.Type.systemBars());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }

    // ---------- Verrou (appareil dédié) ----------

    private DevicePolicyManager dpm() {
        return (DevicePolicyManager) getSystemService(Context.DEVICE_POLICY_SERVICE);
    }

    private ComponentName admin() {
        return new ComponentName(this, KioskAdmin.class);
    }

    private boolean proprietaire() {
        DevicePolicyManager d = dpm();
        return d != null && d.isDeviceOwnerApp(getPackageName());
    }

    private boolean enEpinglage() {
        ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
        return am != null && am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE;
    }

    private void verrouiller() {
        try {
            DevicePolicyManager d = dpm();
            if (d == null) return;
            if (proprietaire()) {
                d.setLockTaskPackages(admin(), new String[] { getPackageName() });
                IntentFilter accueil = new IntentFilter(Intent.ACTION_MAIN);
                accueil.addCategory(Intent.CATEGORY_HOME);
                accueil.addCategory(Intent.CATEGORY_DEFAULT);
                d.addPersistentPreferredActivity(admin(), accueil, new ComponentName(this, MainActivity.class));
                d.setStatusBarDisabled(admin(), true);
                d.setKeyguardDisabled(admin(), true);
            }
            // Épinglage sans sortie : seulement si l'appareil l'autorise (propriétaire, ou parc Zedeka qui l'a permis).
            if (d.isLockTaskPermitted(getPackageName()) && !enEpinglage()) startLockTask();
        } catch (Exception ignored) {}
    }

    private void deverrouiller(boolean liberer) {
        try {
            if (enEpinglage()) stopLockTask();
            if (proprietaire()) {
                DevicePolicyManager d = dpm();
                d.clearPackagePersistentPreferredActivities(admin(), getPackageName());
                d.setStatusBarDisabled(admin(), false);
                d.setKeyguardDisabled(admin(), false);
                if (liberer) {
                    d.setLockTaskPackages(admin(), new String[0]);
                    d.clearDeviceOwnerApp(getPackageName());
                }
            }
        } catch (Exception ignored) {}
    }

    // ---------- Menu caché ----------

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        if (ev.getActionMasked() == MotionEvent.ACTION_DOWN) {
            float coin = 90 * getResources().getDisplayMetrics().density;
            if (ev.getX() < coin && ev.getY() < coin) compterTouche();
        }
        return super.dispatchTouchEvent(ev);
    }

    private void compterTouche() {
        long now = System.currentTimeMillis();
        touches.add(now);
        while (!touches.isEmpty() && now - touches.get(0) > DELAI_MENU_MS) touches.remove(0);
        if (touches.size() >= TOUCHES_MENU) {
            touches.clear();
            demanderCode();
        }
    }

    private EditText champCode() {
        EditText e = new EditText(this);
        e.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        e.setHint("4 à 8 chiffres");
        int p = (int) (20 * getResources().getDisplayMetrics().density);
        e.setPadding(p, p, p, p);
        return e;
    }

    private void demanderCode() {
        if (menuOuvert) return;
        menuOuvert = true;
        EditText champ = champCode();
        boolean premier = !Reglages.aUnCode(this);
        new AlertDialog.Builder(this)
            .setTitle(premier ? "Choisir le code de sortie" : "Code de sortie")
            .setMessage(premier ? "Ce code protège le menu de l'écran. Gardez-le : il sera demandé à chaque fois." : null)
            .setView(champ)
            .setPositiveButton("Valider", (dlg, w) -> {
                String code = champ.getText().toString().trim();
                if (premier) {
                    if (code.length() < 4 || code.length() > 8) {
                        Toast.makeText(this, "Le code doit avoir 4 à 8 chiffres", Toast.LENGTH_LONG).show();
                        return;
                    }
                    Reglages.definirCode(this, code);
                    menu();
                } else if (Reglages.codeJuste(this, code)) {
                    menu();
                } else {
                    Toast.makeText(this, "Code faux", Toast.LENGTH_LONG).show();
                }
            })
            .setNegativeButton("Annuler", null)
            .setOnDismissListener(d -> {
                menuOuvert = false;
                pleinEcran();
            })
            .show();
        champ.requestFocus();
    }

    private void menu() {
        List<String> choix = new ArrayList<>();
        List<Runnable> actions = new ArrayList<>();
        String nom = Reglages.nom(this);

        choix.add("Recharger l'écran");
        actions.add(() -> getBridge().getWebView().loadUrl(Reglages.adresse(this)));

        choix.add("Changer d'écran" + (nom != null ? " (actuel : " + nom + ")" : ""));
        actions.add(() -> {
            Reglages.oublier(this);
            getBridge().getWebView().loadUrl(Reglages.CHOIX);
        });

        choix.add("Changer le code de sortie");
        actions.add(this::nouveauCode);

        choix.add("Quitter le mode kiosque (réglages Android)");
        actions.add(() -> {
            kiosqueEnPause = true;
            deverrouiller(false);
            try {
                startActivity(new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Exception ignored) {}
        });

        if (proprietaire()) {
            choix.add("Libérer l'appareil (retirer le verrou complet)");
            actions.add(() -> new AlertDialog.Builder(this)
                .setTitle("Libérer l'appareil ?")
                .setMessage("L'écran ne sera plus verrouillé. Pour le reverrouiller, il faudra réinitialiser l'appareil et refaire la commande d'installation.")
                .setPositiveButton("Libérer", (d, w) -> {
                    kiosqueEnPause = true;
                    deverrouiller(true);
                    Toast.makeText(this, "Appareil libéré", Toast.LENGTH_LONG).show();
                })
                .setNegativeButton("Annuler", null)
                .show());
        }

        new AlertDialog.Builder(this)
            .setTitle("Zedeka Écran")
            .setItems(choix.toArray(new String[0]), (d, i) -> actions.get(i).run())
            .setNegativeButton("Fermer", null)
            .setOnDismissListener(d -> pleinEcran())
            .show();
    }

    private void nouveauCode() {
        EditText champ = champCode();
        new AlertDialog.Builder(this)
            .setTitle("Nouveau code de sortie")
            .setView(champ)
            .setPositiveButton("Enregistrer", (d, w) -> {
                String code = champ.getText().toString().trim();
                if (code.length() < 4 || code.length() > 8) {
                    Toast.makeText(this, "Le code doit avoir 4 à 8 chiffres", Toast.LENGTH_LONG).show();
                    return;
                }
                Reglages.definirCode(this, code);
                Toast.makeText(this, "Code enregistré", Toast.LENGTH_SHORT).show();
            })
            .setNegativeButton("Annuler", null)
            .setOnDismissListener(d -> pleinEcran())
            .show();
    }
}
