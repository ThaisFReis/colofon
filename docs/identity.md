# Visual identity and voice

Decided on 2026-12-02 from four research tracks (color and typography, brand landscape, name and voice,
interface and motion) and a comparison of three directions. Visual: **Acervo**, with the action color in
**vivid petrol teal**.

**Name: Colofon.** A colophon is the page at the end of a book that records who made it, when and how: it makes
sure the work travels on with the right authorship, as the protocol does with an estate. This is the Dutch and
Scandinavian spelling, easier to read in Portuguese than "colophon". `colofon.com.br` was available on
2026-12-02; `.com` and `.io` were registered, with no website. The trademark search at INPI (the Brazilian
trademark office) is pending.

**Slogan: "For those who stay, everything in order."** (Portuguese original: "Para quem fica, tudo em ordem.")
Support line for technical material: "Private for the family. Verifiable for the law." (Portuguese original:
"Privado para a família. Verificável para a lei.")

Positioning: inheritance by way of the law. Self-custody with Brazilian succession (probate, notary, lawyer)
as part of the flow, and heir privacy presented as care for the family.

## Colors

Every text color was checked against its own background (WCAG AA, minimum 4.5:1).

### Light (default: app, probate report, site)

| Token | Value | Use | Contrast |
| --- | --- | --- | --- |
| `--paper` | `#FBFAF7` | background | — |
| `--sand` | `#F1ECE0` | blocks, highlight cards | — |
| `--text` | `#45403A` | text | 9.8 on paper · 8.7 on sand |
| `--text-2` | `#6E675D` | secondary text | 5.3 on paper · 4.7 on sand |
| `--action` | `#1E6B78` | buttons, links, card titles, active states | 5.9 on paper · button with white text 6.1 |
| `--action-soft` | `rgba(30, 107, 120, 0.10)` | badge background ("Plan active") | — |
| `--irreversible` | `#A24A2A` | irreversible action (confirm death, execute), warnings | 5.7 on paper · 5.0 on sand · button 5.9 |
| `--done` | `#3C6B3A` | completed | 6.0 on paper · 5.3 on sand |

### Dark (videos, cover)

| Token | Value | Use | Contrast |
| --- | --- | --- | --- |
| `--night` | `#121419` | background | — |
| `--text` | `#ECE8DF` | text | 15.1 |
| `--text-2` | `#A39E93` | secondary text | 6.9 |
| `--action` | `#7FC3CE` | action, the "light" of the proof in the videos | 9.3 |
| `--sand` | `#D8C7A1` | warm highlights | 11.1 |
| `--irreversible` | `#E07A55` | irreversible action, warnings | 6.2 |
| `--done` | `#8CC27E` | completed | 8.9 |

The irreversible (terracotta) and completed tones come from the Amparo direction. Terracotta has the same
lightness as the petrol teal and differs only in hue: every irreversible action also carries explicit text
("this cannot be undone"), never color alone.

Why petrol teal: the previous navy had the same lightness as the text and read as black. Petrol teal conveys
care and calm, pairs with sand (water in the sertão, Brazil's semi-arid backlands) and is not mistaken for a
bank. In signed documents, the ink blue `#2D5A8C` may appear only as the signature color.

## Typography

- **Newsreader** (book serif): headings and documents.
- **Public Sans** (institutional sans serif): interface and body, minimum 16 px.
- **JetBrains Mono**: identifiers, hashes, on-chain values.

## Voice

1. **State the fact in plain words, once and early.** "If you die, or if you can no longer check in…", not
   "When you are gone…".
2. **Give control in the second person, without presuming what the person feels.** "You choose who receives
   and when."
3. **Show the deadlines up front.** "If you do not check in for 90 days, we open a 30-day grace period and
   warn you first." Never a countdown.
4. **Sober confirmations, with the legal limit.** "Confirm only if you are sure. This does not release the
   funds right away: it starts a 30-day grace period, and the plan follows the probate rules."
5. **No fear and no promises.** "Leave everything in order for those who stay", not "Your heirs could lose
   everything".
6. **Say what the product does not do.** "Nobody on the team can touch your assets." Technical terms
   ("non-custodial", "zero knowledge") always come with a plain-language sentence.

Sources: Content Design London (design for death and bereavement), Stanford Web Credibility Guidelines, GOV.UK,
NN/g.

## Motion

- **Product:** productive motion. State changes with a 150 to 240 ms fade, curve
  `cubic-bezier(0.2, 0, 0.38, 0.9)`, 400 ms at most. State that did not change does not animate. Respect
  `prefers-reduced-motion`.
- **Videos:** can be expressive (entrances, the light of the proof), but with no aggressive stamps or alarm.
- **On-chain progress:** show the real state ("sending", "waiting for network confirmation"), no fake progress
  bar.
- **Reminders:** rare, with a fixed date. No time limits in bereavement flows (WCAG 2.2.1).

## Avoid

Crypto orbs and neon, "wealth", "zero KYC"; candles, lilies, black borders, pure black background; stock photo
families; badges with no link to verify them; names with Will, Legacy or Heir (SoroWill, InheritX and Legacy
Suite already exist on Stellar).
