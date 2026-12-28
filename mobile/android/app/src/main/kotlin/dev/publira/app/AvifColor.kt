package dev.publira.app

import android.graphics.BitmapFactory
import android.graphics.ColorSpace
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.nio.ByteBuffer
import java.util.zip.CRC32
import java.util.zip.DeflaterOutputStream

/**
 * What an AVIF states about the color of its samples, which libavif's binding
 * for Android does not hand out: the code points of ITU-T H.273, and the ICC
 * profile that stands in for them.
 */
class AvifColor(val primaries: Int, val transfer: Int, private val profile: ByteArray?) {
    val isPq get() = transfer == TRANSFER_PQ
    val isHlg get() = transfer == TRANSFER_HLG

    /** The color space of the samples of an image in SDR, or null for one Android has no name for. */
    fun sdrColorSpace(): ColorSpace? {
        if (profile != null) {
            return colorSpaceOf(profile)
        }
        val parameters =
            when (transfer) {
                TRANSFER_SRGB -> rgb(ColorSpace.Named.SRGB).transferParameters
                1, 6, 14, 15 -> rgb(ColorSpace.Named.BT2020).transferParameters
                else -> null
            }
        return withTransfer(parameters)
    }

    /** The primaries of the image under the transfer function of sRGB. */
    fun baseColorSpace(): ColorSpace? = withTransfer(rgb(ColorSpace.Named.SRGB).transferParameters)

    private fun withTransfer(parameters: ColorSpace.Rgb.TransferParameters?): ColorSpace? {
        parameters ?: return null
        val named =
            when (primaries) {
                1 -> ColorSpace.Named.SRGB
                9 -> ColorSpace.Named.BT2020
                12 -> ColorSpace.Named.DISPLAY_P3
                else -> return null
            }
        return ColorSpace.Rgb("AVIF $primaries/$transfer", rgb(named).transform, parameters)
    }

    companion object {
        private const val TRANSFER_SRGB = 13
        private const val TRANSFER_PQ = 16
        private const val TRANSFER_HLG = 18

        /** Reads the `colr` boxes of [avif], or null when it has none. */
        fun read(avif: ByteArray): AvifColor? {
            val properties =
                ByteBuffer.wrap(avif).box("meta")?.apply { position(position() + 4) }
                    ?.box("iprp")?.box("ipco") ?: return null
            var points: Pair<Int, Int>? = null
            var profile: ByteArray? = null
            while (true) {
                val color = properties.box("colr") ?: break
                when (color.fourCharacters()) {
                    "nclx" -> points = points ?: (color.short.toInt() to color.short.toInt())
                    "prof", "rICC" ->
                        profile = profile ?: ByteArray(color.remaining()).also { color.get(it) }
                }
            }
            if (points == null && profile == null) {
                return null
            }
            return AvifColor(points?.first ?: 2, points?.second ?: 2, profile)
        }

        /** The content of the next box of [type], which this buffer is left after. */
        private fun ByteBuffer.box(type: String): ByteBuffer? {
            while (remaining() >= 8) {
                val start = position()
                val size = int.toLong() and 0xffffffffL
                val found = fourCharacters()
                val length =
                    when (size) {
                        0L -> (limit() - start).toLong()
                        1L -> long
                        else -> size
                    }
                val end = start + length
                if (end < position() || end > limit()) {
                    return null
                }
                val content = duplicate().apply { limit(end.toInt()) }
                position(end.toInt())
                if (found == type) {
                    return content
                }
            }
            return null
        }

        private fun ByteBuffer.fourCharacters(): String =
            String(ByteArray(4).also { get(it) }, Charsets.ISO_8859_1)

        private fun rgb(named: ColorSpace.Named) = ColorSpace.get(named) as ColorSpace.Rgb

        /**
         * The color space an ICC profile describes. Android reads a profile only
         * from an image, so it is given one that is nothing but the profile.
         */
        private fun colorSpaceOf(profile: ByteArray): ColorSpace? {
            val png = ByteArrayOutputStream()
            png.write(byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
            png.chunk("IHDR", byteArrayOf(0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0))
            png.chunk("iCCP", byteArrayOf('p'.code.toByte(), 0, 0) + deflated(profile))
            png.chunk("IDAT", deflated(ByteArray(4)))
            png.chunk("IEND", ByteArray(0))
            val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(png.toByteArray(), 0, png.size(), options)
            return options.outColorSpace
        }

        private fun ByteArrayOutputStream.chunk(type: String, data: ByteArray) {
            val typed = type.toByteArray(Charsets.ISO_8859_1) + data
            DataOutputStream(this).run {
                writeInt(data.size)
                write(typed)
                writeInt(CRC32().apply { update(typed) }.value.toInt())
            }
        }

        private fun deflated(data: ByteArray): ByteArray =
            ByteArrayOutputStream().also { out -> DeflaterOutputStream(out).use { it.write(data) } }
                .toByteArray()
    }
}
