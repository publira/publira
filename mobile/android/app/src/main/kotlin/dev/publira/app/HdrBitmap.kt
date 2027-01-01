package dev.publira.app

import android.graphics.Bitmap
import android.graphics.ColorSpace
import android.graphics.Gainmap
import android.os.Build
import android.util.Half
import androidx.annotation.RequiresApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sqrt
import org.aomedia.avif.android.AvifDecoder

/**
 * Decodes the HDR rendition of an image, an AVIF in PQ, HLG, or a wide gamut,
 * into a bitmap Android draws with its range.
 *
 * Android's own decoder refuses an AVIF of 12 bits a channel and takes PQ for
 * sRGB, as of Android 14, so libavif decodes it.
 *
 * An image in PQ or HLG becomes one in SDR with a gain map. A bitmap in PQ would
 * be drawn with 1000 cd/m² at the brightest the screen shows, which leaves the
 * white of the paper gray on a screen with little headroom. With a gain map that
 * white is the white of the pages in SDR, and only what is brighter takes the
 * headroom, as far as there is any.
 */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
object HdrBitmap {
    /** The luminance of SDR white, in cd/m², which the server's renditions take too. */
    private const val SDR_WHITE = 203f

    /** The peak of the screen HLG is shown as on, in cd/m². */
    private const val HLG_PEAK = 1000f

    /**
     * The most pixels a bitmap is decoded to. A page may have twice as many, for
     * which the samples alone would take 192 MB.
     */
    private const val MAX_PIXELS = 12_000_000

    /** The steps of the tables a sample is looked up in, all of those 12 bits have. */
    private const val CODES = 4096

    /** The steps of the table linear light is encoded with. */
    private const val LIGHTS = 65536

    /** Thrown for an image that is no AVIF libavif reads, or in a color space Android has no name for. */
    class UnreadableException(message: String) : Exception(message)

    /** A [bitmap], and the size of the image before it was scaled down to it. */
    class Decoded(val bitmap: Bitmap, val width: Int, val height: Int)

    /** Decodes [avif] no wider than [maxWidth], which null leaves to the image. */
    fun decode(avif: ByteArray, maxWidth: Int?): Decoded {
        val encoded = ByteBuffer.allocateDirect(avif.size).apply { put(avif).rewind() }
        val info = AvifDecoder.Info()
        if (!AvifDecoder.getInfo(encoded, avif.size, info)) {
            throw UnreadableException("not an AVIF")
        }
        val color = AvifColor.read(avif) ?: throw UnreadableException("the AVIF states no color")

        val scale =
            min(
                min(1.0, (maxWidth ?: info.width).toDouble() / info.width),
                sqrt(MAX_PIXELS / (info.width.toDouble() * info.height)),
            )
        val width = max(1, (info.width * scale).roundToInt())
        val height = max(1, (info.height * scale).roundToInt())

        fun samples(config: Bitmap.Config): Bitmap {
            val bitmap = Bitmap.createBitmap(width, height, config)
            if (!AvifDecoder.decode(encoded, avif.size, bitmap)) {
                throw UnreadableException("libavif does not decode the image")
            }
            return bitmap
        }

        val bitmap =
            if (color.isPq || color.isHlg) {
                val space = color.baseColorSpace() ?: throw unknown(color)
                val source = samples(Bitmap.Config.RGBA_F16)
                try {
                    withGainMap(source, space, color.isHlg)
                } finally {
                    source.recycle()
                }
            } else {
                val space = color.sdrColorSpace() ?: throw unknown(color)
                samples(Bitmap.Config.ARGB_8888).apply { setColorSpace(space) }
            }
        // A page is drawn smaller than it is until the reader zooms in.
        bitmap.setHasMipMap(true)
        return Decoded(bitmap, info.width, info.height)
    }

    private fun unknown(color: AvifColor) =
        UnreadableException("no color space for ${color.primaries}/${color.transfer}")

    /**
     * Splits [source], whose samples are PQ or HLG as they are encoded, into what
     * SDR shows and how much brighter each pixel is. A pixel brighter than SDR
     * white keeps its hue: all its channels are divided by the brightest one.
     */
    private fun withGainMap(source: Bitmap, space: ColorSpace, isHlg: Boolean): Bitmap {
        val width = source.width
        val height = source.height
        val rows = ByteBuffer.allocateDirect(source.byteCount).order(ByteOrder.nativeOrder())
        source.copyPixelsToBuffer(rows)
        rows.rewind()
        val samples = rows.asShortBuffer()
        val stride = source.rowBytes / 2

        val linear = if (isHlg) hlgScene() else pqLight()
        val peak =
            if (isHlg) HLG_PEAK / SDR_WHITE else max(1f, linear[brightestCode(samples.duplicate())])

        val base = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888, true, space)
        val gains =
            if (peak > 1f) Bitmap.createBitmap(width, height, Bitmap.Config.ALPHA_8) else null
        val row = ShortArray(stride)
        val colors = ByteArray(width * 4)
        val colorRows = ByteBuffer.allocate(width * 4 * height)
        val gainRow = ByteArray(gains?.rowBytes ?: 0)
        val gainRows = ByteBuffer.allocate(gainRow.size * height)
        val gainScale = 255f / ln(peak)
        val light = FloatArray(3)
        var isOpaque = true

        for (y in 0 until height) {
            samples.position(y * stride)
            samples.get(row)
            for (x in 0 until width) {
                val at = x * 4
                val alpha = alpha(row[at + 3])
                if (alpha < 1f) {
                    isOpaque = false
                }
                for (channel in 0..2) {
                    light[channel] = linear[code(row[at + channel], alpha)]
                }
                if (isHlg) {
                    // The light of the scene as the screen shows it, by BT.2100.
                    val luminance = 0.2627f * light[0] + 0.6780f * light[1] + 0.0593f * light[2]
                    val gain = hlgGain[(luminance * (LIGHTS - 1) + 0.5f).toInt()]
                    for (channel in 0..2) {
                        light[channel] *= gain
                    }
                }
                val brightest = max(light[0], max(light[1], light[2]))
                val gain = max(1f, brightest)
                for (channel in 0..2) {
                    val encoded = srgb[(light[channel] / gain * (LIGHTS - 1) + 0.5f).toInt()]
                    colors[at + channel] = (encoded * alpha + 0.5f).toInt().toByte()
                }
                colors[at + 3] = (255f * alpha + 0.5f).toInt().toByte()
                if (gains != null) {
                    gainRow[x] =
                        if (gain > 1f) min(255, (ln(gain) * gainScale).roundToInt()).toByte() else 0
                }
            }
            colorRows.put(colors)
            gainRows.put(gainRow)
        }
        base.copyPixelsFromBuffer(colorRows.rewind())
        base.setHasAlpha(!isOpaque)
        if (gains != null) {
            gains.copyPixelsFromBuffer(gainRows.rewind())
            base.gainmap =
                Gainmap(gains).apply {
                    setRatioMin(1f, 1f, 1f)
                    setRatioMax(peak, peak, peak)
                    setGamma(1f, 1f, 1f)
                    setEpsilonSdr(0f, 0f, 0f)
                    setEpsilonHdr(0f, 0f, 0f)
                    minDisplayRatioForHdrTransition = 1f
                    displayRatioForFullHdr = peak
                }
        }
        return base
    }

    /**
     * The largest code of any channel. A pixel that is all but transparent is left
     * out: what its samples were is mostly lost to rounding, and the gains of the
     * whole image are scaled to the brightest one.
     */
    private fun brightestCode(samples: java.nio.ShortBuffer): Int {
        val chunk = ShortArray(4096)
        var brightest = 0
        while (samples.hasRemaining()) {
            val count = min(chunk.size, samples.remaining())
            samples.get(chunk, 0, count)
            for (at in 0 until count step 4) {
                val alpha = alpha(chunk[at + 3])
                if (alpha < MIN_ALPHA) {
                    continue
                }
                for (channel in 0..2) {
                    brightest = max(brightest, code(chunk[at + channel], alpha))
                }
            }
        }
        return brightest
    }

    private const val MIN_ALPHA = 1 / 16f

    private val HALF_ONE = Half.toHalf(1f)

    private fun alpha(sample: Short): Float =
        if (sample == HALF_ONE) 1f else Half.toFloat(sample).coerceIn(0f, 1f)

    /** The code of a [sample], which libavif multiplies by the transparency as it is encoded. */
    private fun code(sample: Short, alpha: Float): Int =
        if (alpha == 1f || alpha == 0f) {
            codes[sample.toInt() and 0xffff].toInt()
        } else {
            code(Half.toFloat(sample) / alpha)
        }

    private fun code(sample: Float): Int = (sample.coerceIn(0f, 1f) * (CODES - 1) + 0.5f).toInt()

    /** The step of the tables each half-precision number is at. */
    private val codes =
        ShortArray(65536) {
            val sample = Half.toFloat(it.toShort())
            if (sample.isNaN()) 0 else code(sample).toShort()
        }

    /** The light of each PQ code, by SMPTE ST 2084, where 1 is SDR white. */
    private fun pqLight() =
        FloatArray(CODES) {
            val signal = (it / (CODES - 1f)).pow(1 / 78.84375f)
            val light = max(0f, signal - 0.8359375f) / (18.8515625f - 18.6875f * signal)
            10000f * light.pow(1 / 0.1593017578125f) / SDR_WHITE
        }

    /** The light of the scene each HLG code stands for, by BT.2100. */
    private fun hlgScene() =
        FloatArray(CODES) {
            val signal = it / (CODES - 1f)
            if (signal <= 0.5f) {
                signal * signal / 3
            } else {
                (kotlin.math.exp((signal - 0.55991073f) / 0.17883277f) + 0.28466892f) / 12
            }.coerceAtMost(1f)
        }

    /** What a screen of [HLG_PEAK] multiplies light by, for each luminance of the scene. */
    private val hlgGain by lazy {
        FloatArray(LIGHTS) { HLG_PEAK / SDR_WHITE * (it / (LIGHTS - 1f)).pow(0.2f) }
    }

    /** The 8-bit value of each step of linear light, by the transfer function of sRGB. */
    private val srgb =
        FloatArray(LIGHTS) {
            val light = it / (LIGHTS - 1f)
            255f * if (light <= 0.0031308f) 12.92f * light else 1.055f * light.pow(1 / 2.4f) - 0.055f
        }
}
