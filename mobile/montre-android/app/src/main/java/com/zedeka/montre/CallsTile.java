package com.zedeka.montre;

import android.content.Context;

import androidx.concurrent.futures.CallbackToFutureAdapter;
import androidx.wear.protolayout.ActionBuilders;
import androidx.wear.protolayout.ColorBuilders;
import androidx.wear.protolayout.DimensionBuilders;
import androidx.wear.protolayout.LayoutElementBuilders;
import androidx.wear.protolayout.ModifiersBuilders;
import androidx.wear.protolayout.ResourceBuilders;
import androidx.wear.protolayout.TimelineBuilders;
import androidx.wear.tiles.RequestBuilders;
import androidx.wear.tiles.TileBuilders;
import androidx.wear.tiles.TileService;

import com.google.common.util.concurrent.ListenableFuture;

import java.util.ArrayList;
import java.util.List;

/**
 * Tuile sur le cadran (idée 1 de la maquette, 1er janvier 2027) : en glissant depuis le cadran Google, le serveur voit
 * ses appels en attente et la batterie sans ouvrir l'appli ; « Ouvrir » lance Zedeka Service. Utile quand le kiosque
 * n'est pas complet. Les appels viennent du service en premier plan (WatchService.latest), relu toutes les 5 s.
 */
public class CallsTile extends TileService {
    private static final String RESOURCES = "1";
    private static final int WHITE = 0xFFFFFFFF, MUTED = 0xFFA7B3AC, RED = 0xFFFF8A7A, GREEN_TEXT = 0xFF7FD3A6, AMBER = 0xFFFFB020;

    /** Demande au cadran de redessiner la tuile (appels changés). Sans Wear OS : rien. */
    static void refresh(Context c) {
        try {
            getUpdater(c).requestUpdate(CallsTile.class);
        } catch (RuntimeException ignored) {
            // montre Android classique sans tuiles
        }
    }

    @Override
    protected ListenableFuture<TileBuilders.Tile> onTileRequest(RequestBuilders.TileRequest request) {
        TileBuilders.Tile tile = new TileBuilders.Tile.Builder()
                .setResourcesVersion(RESOURCES)
                .setFreshnessIntervalMillis(60_000)
                .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(layout()))
                .build();
        return CallbackToFutureAdapter.getFuture(done -> done.set(tile));
    }

    @Override
    protected ListenableFuture<ResourceBuilders.Resources> onTileResourcesRequest(RequestBuilders.ResourcesRequest request) {
        ResourceBuilders.Resources res = new ResourceBuilders.Resources.Builder().setVersion(RESOURCES).build();
        return CallbackToFutureAdapter.getFuture(done -> done.set(res));
    }

    private LayoutElementBuilders.LayoutElement layout() {
        Prefs prefs = new Prefs(this);
        Calls calls = WatchService.latest;
        List<Calls.Call> open = new ArrayList<>();
        for (Calls.Call c : calls.list) if ("OPEN".equals(c.status)) open.add(c);
        LayoutElementBuilders.Column.Builder col = new LayoutElementBuilders.Column.Builder()
                .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER);
        col.addContent(text("Zedeka Service", 12, MUTED, false));
        col.addContent(space(4));
        if (!prefs.paired()) {
            col.addContent(text("Montre pas connectée", 15, WHITE, true));
        } else if (!prefs.onDuty()) {
            col.addContent(text("Hors service", 16, WHITE, true));
        } else if (open.isEmpty()) {
            col.addContent(text("✓", 34, GREEN_TEXT, true));
            col.addContent(text("Aucun appel", 15, WHITE, true));
        } else {
            col.addContent(text(String.valueOf(open.size()), 44, RED, true));
            col.addContent(text(open.size() > 1 ? "appels en attente" : "appel en attente", 14, WHITE, true));
            StringBuilder tables = new StringBuilder();
            for (int i = 0; i < open.size() && i < 3; i++) tables.append(i > 0 ? " · " : "").append("Table ").append(open.get(i).table);
            col.addContent(text(tables.toString(), 12, MUTED, false));
        }
        int level = Api.battery(this);
        if (level >= 0) {
            boolean charging = Api.charging(this);
            boolean low = level < 20 && !charging;
            col.addContent(space(4));
            col.addContent(text((charging ? "⚡ " : "🔋 ") + level + " %", 12, low ? AMBER : GREEN_TEXT, true));
        }
        col.addContent(space(8));
        col.addContent(openButton());
        return new LayoutElementBuilders.Box.Builder()
                .setWidth(DimensionBuilders.expand())
                .setHeight(DimensionBuilders.expand())
                .addContent(col.build())
                .build();
    }

    private LayoutElementBuilders.LayoutElement openButton() {
        ActionBuilders.LaunchAction launch = new ActionBuilders.LaunchAction.Builder()
                .setAndroidActivity(new ActionBuilders.AndroidActivity.Builder()
                        .setPackageName(getPackageName())
                        .setClassName(MainActivity.class.getName())
                        .build())
                .build();
        ModifiersBuilders.Modifiers mods = new ModifiersBuilders.Modifiers.Builder()
                .setBackground(new ModifiersBuilders.Background.Builder()
                        .setColor(ColorBuilders.argb(0xFF0E7C4A))
                        .setCorner(new ModifiersBuilders.Corner.Builder().setRadius(DimensionBuilders.dp(18)).build())
                        .build())
                .setClickable(new ModifiersBuilders.Clickable.Builder().setId("ouvrir").setOnClick(launch).build())
                .build();
        return new LayoutElementBuilders.Box.Builder()
                .setWidth(DimensionBuilders.dp(110))
                .setHeight(DimensionBuilders.dp(36))
                .setModifiers(mods)
                .addContent(text("Ouvrir", 14, WHITE, true))
                .build();
    }

    private static LayoutElementBuilders.LayoutElement text(String s, float sp, int color, boolean bold) {
        return new LayoutElementBuilders.Text.Builder()
                .setText(s)
                .setMaxLines(2)
                .setFontStyle(new LayoutElementBuilders.FontStyle.Builder()
                        .setSize(DimensionBuilders.sp(sp))
                        .setColor(ColorBuilders.argb(color))
                        .setWeight(bold ? LayoutElementBuilders.FONT_WEIGHT_BOLD : LayoutElementBuilders.FONT_WEIGHT_NORMAL)
                        .build())
                .build();
    }

    private static LayoutElementBuilders.LayoutElement space(int dp) {
        return new LayoutElementBuilders.Spacer.Builder().setHeight(DimensionBuilders.dp(dp)).build();
    }
}
