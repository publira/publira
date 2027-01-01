package dev.publira.app

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.drawable.Drawable

/**
 * The page that [puzzle], a layout `PictureOverlay` in Dart sends, composes of the
 * tiles of [atlas]. It is drawn from them each time, and no bitmap of it is made.
 */
class PuzzleDrawable(private val atlas: Bitmap, private val puzzle: Map<*, *>) : Drawable() {
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)

    /** Six numbers a tile: its place and size in the page, and its place in the atlas. */
    private val tiles = puzzle["tiles"] as IntArray
    private val atlasWidth = puzzle["atlasWidth"] as Int
    private val atlasHeight = puzzle["atlasHeight"] as Int

    override fun getIntrinsicWidth(): Int = puzzle["width"] as Int

    override fun getIntrinsicHeight(): Int = puzzle["height"] as Int

    override fun draw(canvas: Canvas) {
        for (at in tiles.indices step 6) {
            val x = tiles[at].toFloat()
            val y = tiles[at + 1].toFloat()
            val left = x - tiles[at + 4]
            val top = y - tiles[at + 5]
            canvas.save()
            // The whole atlas behind an opening for the tile: a large atlas is
            // decoded smaller than it is, where a tile begins between two pixels
            // and a source rectangle does not.
            canvas.clipRect(x, y, x + tiles[at + 2], y + tiles[at + 3])
            canvas.drawBitmap(
                atlas,
                null,
                RectF(left, top, left + atlasWidth, top + atlasHeight),
                paint,
            )
            canvas.restore()
        }
    }

    override fun setAlpha(alpha: Int) {
        paint.alpha = alpha
    }

    override fun setColorFilter(filter: ColorFilter?) {
        paint.colorFilter = filter
    }

    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
}
