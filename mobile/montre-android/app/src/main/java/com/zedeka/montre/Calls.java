package com.zedeka.montre;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/** Appels des tables lus sur l'API (même forme que « Mes tables » de l'espace restaurant). */
final class Calls {
    static final class Call {
        String id;
        int table;
        String label;
        String status; // OPEN : en attente ; ACK : « J'arrive » donné
        String ackBy;
        boolean mine;
        boolean ring;
        boolean help;
        String waiterName;
        long rungAt;
        long waitingSince;

        /** Une nouvelle sonnerie du client change rungAt : la montre revibre. */
        String ringKey() { return id + "@" + rungAt; }

        String waited(long now) {
            long min = Math.max(0, (now - waitingSince) / 60_000);
            return min < 1 ? "à l'instant" : "il y a " + min + " min";
        }
    }

    final List<Call> list = new ArrayList<>();
    boolean assigned = true;

    static Calls parse(JSONObject json) {
        Calls out = new Calls();
        out.assigned = json.optBoolean("assigned", true);
        JSONArray arr = json.optJSONArray("calls");
        if (arr == null) return out;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o == null) continue;
            Call c = new Call();
            c.id = o.optString("id");
            c.table = o.optInt("tableNumber");
            c.label = o.optString("label", "Appel");
            c.status = o.optString("status", "OPEN");
            c.ackBy = o.isNull("ackBy") ? null : o.optString("ackBy");
            c.mine = o.optBoolean("mine", true);
            c.ring = o.optBoolean("ring", false);
            c.help = o.optBoolean("help", false);
            c.waiterName = o.isNull("waiterName") ? null : o.optString("waiterName");
            c.rungAt = time(o.optString("rungAt"));
            c.waitingSince = time(o.optString("waitingSince", o.optString("rungAt")));
            out.list.add(c);
        }
        return out;
    }

    private static long time(String iso) {
        try {
            return Instant.parse(iso).toEpochMilli();
        } catch (Exception e) {
            return System.currentTimeMillis();
        }
    }
}
