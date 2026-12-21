# Generates the EpiAware org logos in assets/img/.
#
# The mark is a hexagon holding a small composable DAG that feeds an ensemble
# of trajectories. Two logos share it:
#
# - logo.svg: the mark alone, for the navbar and favicon.
# - epiaware-ecosystem.svg: the mark with the "EpiAware ecosystem" wordmark,
#   for the home page hero and the org profile.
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

const MARK = String(chomp("""
      <polygon points="200,30 364.5,125 364.5,315 200,410 35.5,315 35.5,125" fill="none" stroke="#71809a" stroke-width="3" stroke-linejoin="round" opacity="0.7"/>

      <!-- Composable DAG feeding into an ensemble of trajectories -->
      <circle cx="85" cy="160" r="10" fill="none" stroke="#8b5cf6" stroke-width="3"/>
      <circle cx="65" cy="195" r="10" fill="none" stroke="#0ea5e9" stroke-width="3"/>
      <circle cx="105" cy="195" r="10" fill="none" stroke="#10b981" stroke-width="3"/>
      <circle cx="85" cy="230" r="10" fill="none" stroke="#f43f5e" stroke-width="3"/>

      <path d="M 79,168 L 71,187" fill="none" stroke="#94a3b8" stroke-width="2.25" stroke-linecap="round"/>
      <path d="M 91,168 L 99,187" fill="none" stroke="#94a3b8" stroke-width="2.25" stroke-linecap="round"/>
      <path d="M 71,203 L 79,222" fill="none" stroke="#94a3b8" stroke-width="2.25" stroke-linecap="round"/>
      <path d="M 99,203 L 91,222" fill="none" stroke="#94a3b8" stroke-width="2.25" stroke-linecap="round"/>

      <path d="M 125,195 L 145,195" fill="none" stroke="#94a3b8" stroke-width="2.25" stroke-linecap="round" stroke-dasharray="3 3"/>

      <path d="M 145,240 C 165,240 185,130 215,130 C 235,130 250,160 260,185" fill="none" stroke="#8b5cf6" stroke-width="3" opacity="0.4"/>
      <path d="M 145,245 C 165,245 185,140 215,140 C 235,140 250,170 260,195" fill="none" stroke="#0ea5e9" stroke-width="3" opacity="0.5"/>
      <path d="M 145,235 C 165,235 185,150 215,150 C 235,150 250,175 260,190" fill="none" stroke="#f43f5e" stroke-width="3" opacity="0.6"/>

      <path d="M 260,185 C 270,210 280,240 310,230" fill="none" stroke="#8b5cf6" stroke-width="3" opacity="0.4" stroke-dasharray="4 4"/>
      <path d="M 260,195 C 270,225 280,250 310,245" fill="none" stroke="#0ea5e9" stroke-width="3" opacity="0.5" stroke-dasharray="4 4"/>
      <path d="M 260,190 C 270,215 280,235 310,235" fill="none" stroke="#f43f5e" stroke-width="3" opacity="0.6" stroke-dasharray="4 4"/>

      <circle cx="160" cy="230" r="2.5" fill="#e2e8f0" stroke="#64748b" stroke-width="2.25"/>
      <circle cx="175" cy="185" r="2.5" fill="#e2e8f0" stroke="#64748b" stroke-width="2.25"/>
      <circle cx="195" cy="142" r="2.5" fill="#e2e8f0" stroke="#64748b" stroke-width="2.25"/>
      <circle cx="215" cy="138" r="2.5" fill="#e2e8f0" stroke="#64748b" stroke-width="2.25"/>
      <circle cx="235" cy="160" r="2.5" fill="#e2e8f0" stroke="#64748b" stroke-width="2.25"/>
      <circle cx="255" cy="195" r="2.5" fill="#e2e8f0" stroke="#64748b" stroke-width="2.25"/>
    """))

const WORDMARK = String(chomp("""
      <text x="200" y="340" font-family="system-ui, -apple-system, sans-serif" font-size="34" font-weight="600" fill="#71809a" text-anchor="middle" letter-spacing="1">EpiAware</text>
      <text x="200" y="365" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="500" fill="#8090a6" text-anchor="middle" letter-spacing="6">ECOSYSTEM</text>
    """))

const OUT = joinpath(@__DIR__, "..", "img")

function svg(height::Int, label::String, body::String)
    return string(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 400 ",
        height, "\" role=\"img\" aria-label=\"", label, "\">\n",
        "  <title>", label, "</title>\n",
        body, "\n",
        "</svg>\n"
    )
end

"The same SVG for dark backgrounds: the greys swapped, nothing else."
dark(s::String) = replace(s, GREY_SWAPS...)

const LOGOS = (
    "logo" => svg(420, "EpiAware", MARK),
    "epiaware-ecosystem" => svg(
        440, "EpiAware ecosystem logo", string(MARK, "\n\n", WORDMARK))
)

for (name, light) in LOGOS
    for (suffix, content) in (("", light), ("-dark", dark(light)))
        file = joinpath(OUT, string(name, suffix, ".svg"))
        write(file, content)
        println("wrote assets/img/", basename(file))
    end
end
