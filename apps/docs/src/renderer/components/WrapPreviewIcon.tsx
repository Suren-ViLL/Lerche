import React from 'react'

/**
 * Miniature 18x18 schematic preview icons for Word's 10 Wrap Text modes.
 * Crisp monochrome lines + accent image silhouette so users can see text flow
 * at a glance in both the right-click submenu and the Picture Format ribbon.
 */
export function WrapPreviewIcon({ value }: { value: string | null }): React.JSX.Element {
  const line = 'currentColor'
  const boxFill = 'var(--word-blue, #2563eb)'

  switch (value) {
    // In line with text: image sits inline on the middle text row
    case null:
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M2 4h14M2 14h14" stroke={line} strokeOpacity="0.45" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M2 11h3M13 11h3" stroke={line} strokeOpacity="0.7" strokeWidth="1.2" strokeLinecap="round" />
          <rect x="6" y="6.2" width="6" height="5.4" rx="1" fill={boxFill} fillOpacity="0.85" />
        </svg>
      )

    // Square (left): image on left, text wraps around right + top/bottom
    case 'square-left':
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M2 3.5h14M10 6.8h6M10 9.6h6M10 12.4h6M2 15.2h14" stroke={line} strokeOpacity="0.6" strokeWidth="1.2" strokeLinecap="round" />
          <rect x="2" y="6" width="6.2" height="7" rx="1" fill={boxFill} fillOpacity="0.85" />
        </svg>
      )

    // Square (right): image on right, text wraps around left + top/bottom
    case 'square-right':
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M2 3.5h14M2 6.8h6M2 9.6h6M2 12.4h6M2 15.2h14" stroke={line} strokeOpacity="0.6" strokeWidth="1.2" strokeLinecap="round" />
          <rect x="9.8" y="6" width="6.2" height="7" rx="1" fill={boxFill} fillOpacity="0.85" />
        </svg>
      )

    // Tight (left): diamond silhouette on left, lines hug contour closely
    case 'tight-left':
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M2 3.5h14M8.5 6.8h7.5M10.2 9.6h5.8M8.5 12.4h7.5M2 15.2h14" stroke={line} strokeOpacity="0.6" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M5.4 5.6 8.8 9.5 5.4 13.4 2 9.5Z" fill={boxFill} fillOpacity="0.85" />
        </svg>
      )

    // Tight (right): diamond silhouette on right, lines hug contour closely
    case 'tight-right':
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M2 3.5h14M2 6.8h7.5M2 9.6h5.8M2 12.4h7.5M2 15.2h14" stroke={line} strokeOpacity="0.6" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M12.6 5.6 16 9.5 12.6 13.4 9.2 9.5Z" fill={boxFill} fillOpacity="0.85" />
        </svg>
      )

    // Through (left): open C-shape silhouette with middle line stepping into cavity
    case 'through-left':
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M2 3.5h14M9.5 6.8h6.5M6.8 9.6h9.2M9.5 12.4h6.5M2 15.2h14" stroke={line} strokeOpacity="0.6" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M2 6h6v1.8H4.6v3.4H8V13H2V6Z" fill={boxFill} fillOpacity="0.85" />
        </svg>
      )

    // Through (right): mirrored open C-shape with middle line stepping into cavity
    case 'through-right':
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M2 3.5h14M2 6.8h6.5M2 9.6h9.2M2 12.4h6.5M2 15.2h14" stroke={line} strokeOpacity="0.6" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M10 6h6v7h-6v-1.8h3.4V7.8H10V6Z" fill={boxFill} fillOpacity="0.85" />
        </svg>
      )

    // Top and Bottom: text only above and below, clear horizontal band around image
    case 'topBottom':
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M2 3.5h14M2 15h14" stroke={line} strokeOpacity="0.65" strokeWidth="1.2" strokeLinecap="round" />
          <rect x="4" y="6.2" width="10" height="6" rx="1" fill={boxFill} fillOpacity="0.85" />
        </svg>
      )

    // Behind text: pale image behind bold uninterrupted text lines
    case 'behind':
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <rect x="4.5" y="5" width="9" height="8" rx="1.2" fill={boxFill} fillOpacity="0.32" stroke={boxFill} strokeOpacity="0.6" strokeWidth="1" />
          <path d="M2 4h14M2 7.3h14M2 10.6h14M2 14h14" stroke={line} strokeOpacity="0.85" strokeWidth="1.25" strokeLinecap="round" />
        </svg>
      )

    // In front of text: solid image masking the text behind it
    case 'inFront':
    default:
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M2 4h14M2 7.3h2.2M13.8 7.3H16M2 10.6h2.2M13.8 10.6H16M2 14h14" stroke={line} strokeOpacity="0.55" strokeWidth="1.2" strokeLinecap="round" />
          <rect x="4.5" y="5" width="9" height="8" rx="1.2" fill={boxFill} />
        </svg>
      )
  }
}
