# Generates the EpiAware org logos in assets/img/.
#
# The mark shows three parts (violet, sky and emerald nodes) joining into one
# epidemic curve (rose): composition and infectious disease in one picture.
# It follows the house style of the package logos: a faint slate hexagon and
# the shared palette. Three logos share it:
#
# - logo.svg: the hexagon and mark, for full-size use.
# - epiaware-ecosystem.svg: the same with the "EpiAware ecosystem"
#   wordmark, for the home page hero and the org profile.
# - logo-small.svg: the mark redrawn for 16 to 48 px, without the hexagon,
#   with larger nodes and thicker stems, for the favicon and navbar.
#
# Every logo also has a -dark version for dark backgrounds. All EpiAware
# logos share one grey palette, and the dark version is the same SVG with
# the greys swapped (see GREY_SWAPS). The accent colours are unchanged.
#
# Run from the repository root:
#     julia assets/logo/make_logo.jl

"Light grey => dark grey, shared with the package logos."
const GREY_SWAPS = (
    "#71809a" => "#cbd5e1",
    "#8090a6" => "#a8b3c4",
    "#94a3b8" => "#7c8aa0"
)

const HEX = """  <polygon points="200,30 364.5,125 364.5,315 200,410 35.5,315 35.5,125" \
fill="none" stroke="#71809a" stroke-width="3" stroke-linejoin="round" \
opacity="0.7"/>"""

# The mark at full size, centred on the hexagon at (200, 220).
const MARK = String(chomp("""
      <g fill="none" stroke-linecap="round" stroke-width="7">
        <path d="M 118,160 C 140,160 140,220 158,220" stroke="#8b5cf6"/>
        <path d="M 118,220 H 158" stroke="#0ea5e9"/>
        <path d="M 118,280 C 140,280 140,220 158,220" stroke="#10b981"/>
      </g>
      <g stroke-width="7">
        <circle cx="102" cy="160" r="15" fill="#8b5cf6" fill-opacity="0.18" stroke="#8b5cf6"/>
        <circle cx="102" cy="220" r="15" fill="#0ea5e9" fill-opacity="0.18" stroke="#0ea5e9"/>
        <circle cx="102" cy="280" r="15" fill="#10b981" fill-opacity="0.18" stroke="#10b981"/>
      </g>
      <path d="M 158,220 C 190,220 205,140 238,140 C 272,140 282,280 322,280" fill="none" stroke="#f43f5e" stroke-width="11" stroke-linecap="round"/>
    """))

const WORDMARK = String(chomp("""
      <text x="200" y="340" font-family="system-ui, -apple-system, sans-serif" font-size="34" font-weight="600" fill="#71809a" text-anchor="middle" letter-spacing="1">EpiAware</text>
      <text x="200" y="365" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="500" fill="#8090a6" text-anchor="middle" letter-spacing="6">ECOSYSTEM</text>
    """))

# The mark for 16 to 48 px: no hexagon, larger nodes, thicker stems and a
# slightly lower curve, so the three parts stay visible at favicon size.
const SMALL = String(chomp("""
      <g fill="none" stroke-linecap="round" stroke-width="2.8">
        <path d="M 7,7 C 10,7 10,16 13,16" stroke="#8b5cf6"/>
        <path d="M 7,16 H 13" stroke="#0ea5e9"/>
        <path d="M 7,25 C 10,25 10,16 13,16" stroke="#10b981"/>
      </g>
      <circle cx="4.5" cy="7" r="3.4" fill="#8b5cf6"/>
      <circle cx="4.5" cy="16" r="3.4" fill="#0ea5e9"/>
      <circle cx="4.5" cy="25" r="3.4" fill="#10b981"/>
      <path d="M 13,16 C 16,16 17,9 21,9 C 25,9 26,24 30,24" fill="none" stroke="#f43f5e" stroke-width="3.2" stroke-linecap="round"/>
    """))

const OUT = joinpath(@__DIR__, "..", "img")

function svg(viewbox::String, label::String, body::String)
    return string(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"", viewbox,
        "\" role=\"img\" aria-label=\"", label, "\">\n",
        "  <title>", label, "</title>\n",
        body, "\n",
        "</svg>\n"
    )
end

"The same SVG for dark backgrounds: the greys swapped, nothing else."
dark(s::String) = replace(s, GREY_SWAPS...)

const LOGOS = (
    "logo" => svg("0 0 400 420", "EpiAware", string(HEX, "\n", MARK)),
    "epiaware-ecosystem" => svg(
        "0 0 400 440", "EpiAware ecosystem logo",
        string(
            HEX, "\n  <g transform=\"translate(0,-30)\">\n", MARK,
            "\n  </g>\n", WORDMARK
        )
    ),
    "logo-small" => svg("0 0 32 32", "EpiAware", SMALL)
)

for (name, light) in LOGOS
    for (suffix, content) in (("", light), ("-dark", dark(light)))
        file = joinpath(OUT, string(name, suffix, ".svg"))
        write(file, content)
        println("wrote assets/img/", basename(file))
    end
end
