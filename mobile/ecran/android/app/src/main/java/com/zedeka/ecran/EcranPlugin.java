package com.zedeka.ecran;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

// Pont entre la page de choix (www/index.html, dans l'appli) et l'appareil : liste des écrans, écran choisi.
@CapacitorPlugin(name = "ZedekaEcran")
public class EcranPlugin extends Plugin {

    // Liste des écrans publiée avec le site (frontend/public/ecrans.json) : un nouvel écran s'ajoute là, sans
    // nouvelle version de l'appli. Sans réseau, la page de choix garde sa propre liste.
    @PluginMethod
    public void liste(PluginCall call) {
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(Reglages.SITE + "/ecrans.json").openConnection();
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.setUseCaches(false);
                if (conn.getResponseCode() != 200) throw new Exception("HTTP " + conn.getResponseCode());
                InputStream in = conn.getInputStream();
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) > 0 && out.size() < 64 * 1024) out.write(buf, 0, n);
                JSObject r = new JSObject();
                r.put("json", out.toString(StandardCharsets.UTF_8.name()));
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Liste des écrans introuvable : " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @PluginMethod
    public void actuel(PluginCall call) {
        JSObject r = new JSObject();
        String chemin = Reglages.chemin(getContext());
        if (chemin != null) {
            r.put("chemin", chemin);
            r.put("nom", Reglages.nom(getContext()));
            r.put("url", Reglages.SITE + chemin);
        }
        call.resolve(r);
    }

    @PluginMethod
    public void choisir(PluginCall call) {
        String chemin = call.getString("chemin");
        if (!Reglages.cheminValide(chemin)) {
            call.reject("Écran inconnu");
            return;
        }
        Reglages.choisir(getContext(), chemin, call.getString("nom", chemin));
        JSObject r = new JSObject();
        r.put("url", Reglages.SITE + chemin);
        call.resolve(r);
    }
}
