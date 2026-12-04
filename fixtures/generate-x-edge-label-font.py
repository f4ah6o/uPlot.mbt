# SPDX-License-Identifier: CC0-1.0
"""Generate the CC0 test font x-edge-labels.ttf from rectangle glyphs."""

from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen


def main():
    # At 40 px, the digits are 66, 66, 60 and 4 px wide respectively.
    # The narrow 9 occupies a lower band so it is absent from the wide
    # glyphs' raster rows but still contributes to horizontal collision checks.
    dimensions = {
        "0": (1650, 350, 750),
        "1": (1650, 350, 750),
        "8": (1500, 350, 750),
        "9": (100, 0, 250),
    }
    glyphs = {".notdef": TTGlyphPen(None).glyph()}
    metrics = {".notdef": (0, 0)}
    for digit, (width, bottom, top) in dimensions.items():
        pen = TTGlyphPen(None)
        pen.moveTo((0, bottom))
        pen.lineTo((width, bottom))
        pen.lineTo((width, top))
        pen.lineTo((0, top))
        pen.closePath()
        glyphs[digit] = pen.glyph()
        metrics[digit] = (width, 0)

    font = FontBuilder(1000, isTTF=True)
    font.setupGlyphOrder(list(glyphs))
    font.setupCharacterMap({ord(digit): digit for digit in dimensions})
    font.setupGlyf(glyphs)
    font.setupHorizontalMetrics(metrics)
    font.setupHorizontalHeader(ascent=800, descent=-200)
    font.setupNameTable({
        "familyName": "X Edge Labels Fixture",
        "styleName": "Regular",
        "fullName": "X Edge Labels Fixture",
        "psName": "XEdgeLabelsFixture",
        "licenseDescription": "CC0 1.0 Universal",
        "licenseInfoURL": "https://creativecommons.org/publicdomain/zero/1.0/",
    })
    font.setupOS2(
        sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200
    )
    font.setupPost()
    font.font.recalcTimestamp = False
    font.font["head"].created = font.font["head"].modified = 2082844800
    font.save(Path(__file__).with_name("x-edge-labels.ttf"))


if __name__ == "__main__":
    main()
