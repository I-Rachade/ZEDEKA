package com.zedeka.montre;

import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;

/**
 * Accueil de la montre (design A, 1er janvier 2027) : anneau de batterie tout autour de l'écran rond.
 * Plein = chargée ; il se vide dans le sens des aiguilles à partir du haut. Vert, orange sous 20 %, vert vif en charge.
 */
final class BatteryRing extends Drawable {
    private final int level;
    private final Paint track = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint arc = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float stroke;
    private final RectF box = new RectF();

    BatteryRing(int level, int color, float stroke) {
        this.level = Math.max(0, Math.min(100, level));
        this.stroke = stroke;
        track.setStyle(Paint.Style.STROKE);
        track.setStrokeWidth(stroke);
        track.setColor(0xFF1F2A24);
        arc.setStyle(Paint.Style.STROKE);
        arc.setStrokeWidth(stroke);
        arc.setStrokeCap(Paint.Cap.ROUND);
        arc.setColor(color);
    }

    @Override
    public void draw(Canvas c) {
        float w = getBounds().width(), h = getBounds().height();
        float size = Math.min(w, h) - stroke;
        float left = getBounds().left + (w - size) / 2f, top = getBounds().top + (h - size) / 2f;
        box.set(left, top, left + size, top + size);
        c.drawOval(box, track);
        c.drawArc(box, -90f, 360f * level / 100f, false, arc);
    }

    @Override
    public void setAlpha(int alpha) {
        arc.setAlpha(alpha);
        track.setAlpha(alpha);
    }

    @Override
    public void setColorFilter(ColorFilter cf) {
        arc.setColorFilter(cf);
        track.setColorFilter(cf);
    }

    @Override
    public int getOpacity() {
        return PixelFormat.TRANSLUCENT;
    }
}
