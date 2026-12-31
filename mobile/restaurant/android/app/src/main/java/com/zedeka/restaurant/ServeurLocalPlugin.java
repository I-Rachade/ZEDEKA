package com.zedeka.restaurant;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.URL;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

// Réglage « Cet appareil est le serveur local » de la page de démarrage de l'appli (www/index.html, #reglage) :
// télécharge le programme du serveur (une fois, ~27 Mo), puis démarre ou arrête ServeurLocalService.
@CapacitorPlugin(
    name = "ZedekaServeurLocal",
    permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class ServeurLocalPlugin extends Plugin {
    private volatile boolean downloading = false;

    @PluginMethod
    public void statut(PluginCall call) {
        Context c = getContext();
        JSObject r = new JSObject();
        r.put("possible", ServeurLocalService.sqlite(c).isFile());
        // Version de SQLite dans l'appli : le programme téléchargé doit être construit pour la même.
        r.put("sqlite", c.getString(R.string.serveur_sqlite));
        r.put("installe", ServeurLocalService.installe(c));
        r.put("actif", ServeurLocalService.actif(c));
        r.put("telechargement", downloading);
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        r.put("ip", ipWifi(c));
        r.put("batterieLibre", pm == null || pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        call.resolve(r);
    }

    // Télécharge le programme du serveur (zip) et le met en place. Événement « progression » : { recu, total }.
    @PluginMethod
    public void installer(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) { call.reject("Adresse de téléchargement invalide"); return; }
        if (downloading) { call.reject("Téléchargement déjà en cours"); return; }
        downloading = true;
        new Thread(() -> {
            try {
                installerDepuis(url);
                call.resolve();
            } catch (Exception e) {
                call.reject("Téléchargement impossible : " + e.getMessage());
            } finally {
                downloading = false;
            }
        }, "serveur-local-installation").start();
    }

    private void installerDepuis(String url) throws Exception {
        Context c = getContext();
        File base = ServeurLocalService.base(c);
        File tmp = new File(base, "programme.nouveau");
        supprimer(tmp);
        tmp.mkdirs();
        HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
        con.setInstanceFollowRedirects(true);
        con.setConnectTimeout(20000);
        con.setReadTimeout(60000);
        if (con.getResponseCode() != 200) throw new Exception("réponse " + con.getResponseCode());
        long total = con.getContentLengthLong();
        String root = tmp.getCanonicalPath() + File.separator;
        long[] recu = { 0 };
        long[] dernier = { 0 };
        try (InputStream raw = new BufferedInputStream(con.getInputStream()) {
                 @Override public int read(byte[] b, int off, int len) throws java.io.IOException {
                     int n = super.read(b, off, len);
                     if (n > 0) {
                         recu[0] += n;
                         if (recu[0] - dernier[0] > 512 * 1024) {
                             dernier[0] = recu[0];
                             JSObject p = new JSObject();
                             p.put("recu", recu[0]);
                             p.put("total", total);
                             notifyListeners("progression", p);
                         }
                     }
                     return n;
                 }
             };
             ZipInputStream zip = new ZipInputStream(raw)) {
            byte[] buf = new byte[64 * 1024];
            ZipEntry e;
            while ((e = zip.getNextEntry()) != null) {
                File f = new File(tmp, e.getName());
                // Pas de fichier en dehors du dossier du programme (« ../ » dans le zip).
                if (!f.getCanonicalPath().startsWith(root)) throw new Exception("fichier invalide dans le paquet");
                if (e.isDirectory()) { f.mkdirs(); continue; }
                f.getParentFile().mkdirs();
                try (OutputStream o = new FileOutputStream(f)) {
                    int n;
                    while ((n = zip.read(buf)) > 0) o.write(buf, 0, n);
                }
            }
        }
        if (!new File(tmp, "app/box.mjs").isFile()) throw new Exception("paquet incomplet");
        // Mise en place : le serveur est arrêté pendant l'échange, puis relancé s'il était activé.
        boolean actif = ServeurLocalService.actif(c);
        if (actif) ServeurLocalService.arreter(c);
        File prog = ServeurLocalService.programme(c);
        File old = new File(base, "programme.ancien");
        supprimer(old);
        if (prog.exists() && !prog.renameTo(old)) throw new Exception("mise en place impossible");
        if (!tmp.renameTo(prog)) throw new Exception("mise en place impossible");
        supprimer(old);
        if (actif) ServeurLocalService.demarrer(c);
    }

    @PluginMethod
    public void activer(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "apresNotifications");
            return;
        }
        demarrer(call);
    }

    @PermissionCallback
    private void apresNotifications(PluginCall call) {
        // Sans l'autorisation, le serveur tourne quand même : seule la notification « Serveur local actif » manque.
        demarrer(call);
    }

    private void demarrer(PluginCall call) {
        Context c = getContext();
        if (!ServeurLocalService.installe(c)) { call.reject("Programme du serveur pas encore téléchargé"); return; }
        if (!ServeurLocalService.sqlite(c).isFile()) { call.reject("Cet appareil ne peut pas être serveur (processeur non pris en charge)"); return; }
        ServeurLocalService.setActif(c, true);
        ServeurLocalService.demarrer(c);
        call.resolve();
    }

    @PluginMethod
    public void desactiver(PluginCall call) {
        ServeurLocalService.setActif(getContext(), false);
        ServeurLocalService.arreter(getContext());
        call.resolve();
    }

    // Demande à Android de ne pas mettre l'appli en veille (sinon le serveur peut être coupé la nuit ou écran éteint).
    @PluginMethod
    public void reglagesBatterie(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    // Adresse de l'appareil sur le Wi-Fi (ou l'Ethernet) du restaurant, à saisir sur les autres appareils.
    private static String ipWifi(Context c) {
        try {
            ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
            LinkProperties lp = cm.getLinkProperties(cm.getActiveNetwork());
            if (lp == null) return null;
            for (LinkAddress a : lp.getLinkAddresses()) {
                if (a.getAddress() instanceof Inet4Address && !a.getAddress().isLoopbackAddress()) return a.getAddress().getHostAddress();
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private static void supprimer(File f) {
        if (!f.exists()) return;
        File[] list = f.isDirectory() && !isLink(f) ? f.listFiles() : null;
        if (list != null) for (File x : list) supprimer(x);
        f.delete();
    }

    private static boolean isLink(File f) {
        try { return !f.getCanonicalFile().equals(f.getAbsoluteFile()); } catch (Exception e) { return false; }
    }
}
