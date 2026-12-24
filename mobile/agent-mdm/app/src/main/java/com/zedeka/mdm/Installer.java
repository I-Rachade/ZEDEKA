package com.zedeka.mdm;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.net.Uri;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** Installation / désinstallation : silencieuse en mode propriétaire, proposée à l'utilisateur sinon. */
final class Installer {
    private Installer() {}

    /** Taille maximale d'un APK téléchargé (garde-fou contre un fichier sans fin). */
    private static final long MAX_APK_BYTES = 300L * 1024 * 1024;

    /**
     * Retourne une phrase décrivant ce qui a été fait. Un APK téléchargé n'est installé (ou proposé) que si son
     * empreinte SHA-256 est fournie par le serveur : en mode propriétaire, l'agent la recalcule et vérifie le nom du
     * paquet avant d'installer. Sans empreinte, seule la fiche du magasin est proposée.
     */
    static String offerOrInstall(Context c, String pkg, String name, String url, String sha256) {
        boolean https = url != null && url.startsWith("https://");
        String expected = normalizeSha256(sha256);
        boolean verifiable = https && expected != null;
        if (Admin.isDeviceOwner(c) && verifiable) {
            try {
                installSilently(c, pkg, url, expected);
                return "installation lancée";
            } catch (SecurityException e) {
                // APK altéré ou d'un autre paquet : rien n'est installé ni proposé
                return "refusée : " + e.getMessage();
            } catch (Exception e) {
                // échec réseau : on retombe sur la proposition à l'utilisateur
            }
        }
        Intent open = verifiable ? new Intent(Intent.ACTION_VIEW, Uri.parse(url))
                : new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + pkg));
        Notifier.show(c, ("install:" + pkg).hashCode(), Notifier.CH_ACTION, "Application demandée par votre entreprise",
                "Installez « " + name + " ». Touchez pour l'obtenir.", Notifier.activity(c, open, ("inst:" + pkg).hashCode()));
        return https && expected == null ? "proposée via le magasin (empreinte SHA-256 absente)" : "proposée à l'utilisateur";
    }

    /** Empreinte en 64 caractères hexadécimaux minuscules (les « : » sont tolérés), ou null si invalide. */
    static String normalizeSha256(String v) {
        if (v == null) return null;
        String h = v.trim().replace(":", "").toLowerCase(java.util.Locale.ROOT);
        return h.matches("[0-9a-f]{64}") ? h : null;
    }

    static String uninstall(Context c, String pkg) {
        if (!Inventory.isInstalled(c, pkg)) return "déjà absente";
        if (Admin.isDeviceOwner(c)) {
            c.getPackageManager().getPackageInstaller().uninstall(pkg, statusSender(c, pkg.hashCode()));
            return "désinstallation lancée";
        }
        Intent del = new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + pkg));
        Notifier.show(c, ("remove:" + pkg).hashCode(), Notifier.CH_ACTION, "Désinstallation demandée par votre entreprise",
                "Touchez pour désinstaller « " + Policies.appLabel(c, pkg) + " ».", Notifier.activity(c, del, ("rm:" + pkg).hashCode()));
        return "proposée à l'utilisateur";
    }

    /**
     * Télécharge l'APK dans le cache privé de l'agent en calculant son SHA-256, vérifie l'empreinte puis le nom du
     * paquet, et seulement ensuite le confie à l'installateur. Lève SecurityException si une vérification échoue.
     */
    private static void installSilently(Context c, String pkg, String url, String expectedSha256) throws IOException {
        File apk = new File(c.getCacheDir(), "install-" + System.nanoTime() + ".apk");
        try {
            MessageDigest md;
            try {
                md = MessageDigest.getInstance("SHA-256");
            } catch (NoSuchAlgorithmException e) {
                throw new IOException(e);
            }
            HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
            con.setConnectTimeout(15000);
            con.setReadTimeout(60000);
            con.setInstanceFollowRedirects(false); // pas de redirection vers une adresse en clair
            try (InputStream in = con.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                if (con.getResponseCode() != HttpURLConnection.HTTP_OK) throw new IOException("HTTP " + con.getResponseCode());
                byte[] buf = new byte[65536];
                long total = 0;
                int n;
                while ((n = in.read(buf)) > 0) {
                    total += n;
                    if (total > MAX_APK_BYTES) throw new IOException("APK trop volumineux");
                    md.update(buf, 0, n);
                    out.write(buf, 0, n);
                }
            } finally {
                con.disconnect();
            }
            byte[] want = hex(expectedSha256);
            if (!MessageDigest.isEqual(md.digest(), want)) throw new SecurityException("empreinte SHA-256 différente");
            PackageInfo info = c.getPackageManager().getPackageArchiveInfo(apk.getPath(), 0);
            if (info == null) throw new SecurityException("fichier APK illisible");
            if (!pkg.equals(info.packageName)) throw new SecurityException("paquet " + info.packageName + " au lieu de " + pkg);

            PackageInstaller pi = c.getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(pkg); // l'installateur refuse lui aussi un autre paquet
            int id = pi.createSession(params);
            try (PackageInstaller.Session session = pi.openSession(id);
                 InputStream in = new FileInputStream(apk);
                 OutputStream out = session.openWrite("app.apk", 0, apk.length())) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                session.fsync(out);
                out.close();
                session.commit(statusSender(c, id));
            }
        } finally {
            //noinspection ResultOfMethodCallIgnored
            apk.delete();
        }
    }

    private static byte[] hex(String h) {
        byte[] b = new byte[h.length() / 2];
        for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(h.substring(2 * i, 2 * i + 2), 16);
        return b;
    }

    private static android.content.IntentSender statusSender(Context c, int req) {
        Intent i = new Intent(c, InstallReceiver.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (android.os.Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        return PendingIntent.getBroadcast(c, req, i, flags).getIntentSender();
    }
}
