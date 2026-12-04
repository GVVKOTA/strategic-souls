# Flagship Ultra design handoff

The existing Strategic Souls X 3.0 Design Review remains the design reference. Its eight original pages include the foundations, six-state Action set, and earlier product comps. The new Search States page adds an editable 390px vertical auto-layout specimen for search results, unavailable service, empty scope, and keyboard navigation. It uses an HDFC Bank catalog identity without a price, user account, or private record. [Open the search specimen in Figma](https://www.figma.com/design/oJWZpyiTNywlyf6MYfwnhd/Strategic-Souls-X-3.0---Design-Review?node-id=2026743819-3).

## Foundation and code mapping

| Figma foundation | Production token | Role |
| --- | --- | --- |
| canvas | `--x1-bg` | Workspace canvas |
| surface | `--x1-surface-1` | Input and result hover surface |
| raised | `--x1-surface-2` | Search popup background |
| text | `--x1-text-primary` | Labels and headings |
| secondary | `--x1-text-secondary` | Supporting copy and focus |
| muted | `--x1-text-muted` | Catalog metadata |
| divider and focus | `--x1-divider` and `--x1-divider-strong` | Row separation and popup border |
| global and strategy | `--x51-green` and `--x1-title-blue` | Existing section accents |

The native specimen binds the existing raised and secondary variables. The specimen heading uses the canonical primary text value. The search input uses Inter at 14px on desktop and 16px on mobile. Search results, filters, dismiss, retry, and pin actions use 44px minimum targets. CSS uses the existing graphite surfaces, silver text, and 12px popup radius. [Token definitions](../application/frontend/styles/globals.css) · [Search layout and interaction styles](../application/frontend/styles/x2.css).

| Design state or interaction | React and DOM |
| --- | --- |
| Search field and filters | Native search input and scoped select |
| Results | Named region with focusable result buttons and separate pin actions |
| Loading, partial service failure, empty scope | Live status text, with Retry available on request failure |
| Keyboard | Arrow keys move focus through mounted result buttons. Enter opens the focused result. Escape returns focus to the field and preserves the query. |
| Mobile | Viewport-contained popup with safe-area space, wrapping result text, independently scrolling results, and the same controls as desktop |

The search panel uses the local catalog while the two same-origin server searches resolve. Instrument and community results are tracked by the current request inputs. Changing query or scope aborts obsolete requests. The UI keeps successful results visible during a partial service failure and only shows the empty state once applicable searches settle successfully. [UniversalSearch React implementation](../application/frontend/components/workspace/universal-search.tsx).

## Fullscreen Draw

The Strategy page records the interaction beside the existing 360, 390, 768 and 1440 px frames. Expand opens a native dialog and focuses Done. Tab and Shift+Tab keep focus within the modal. Escape or Done returns focus to Expand. Finished strokes persist across the transition. [Editable interaction note](https://www.figma.com/design/oJWZpyiTNywlyf6MYfwnhd/Strategic-Souls-X-3.0---Design-Review?node-id=2026743822-2) · [Draw React implementation](../application/frontend/features/strategy/draw-canvas.tsx) · [Layout styles](../application/frontend/styles/ss-v3.css).

## Scope

New Figma work covers the search specimen and fullscreen Draw interaction. A complete new product-wide component library, broader responsive product frames, Code Connect publication and a clickable end-to-end prototype remain unverified.
