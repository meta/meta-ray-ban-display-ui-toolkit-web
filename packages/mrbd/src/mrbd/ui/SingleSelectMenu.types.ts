/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the Apache License, Version 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import type { IconSource } from '@wearables-ui-toolkit/foundation/components/IconImage';

export const SingleSelectMenuExpansionDirection = {
  AUTO: 'auto',
  START_TO_END: 'start-to-end',
  END_TO_START: 'end-to-start',
} as const;
export type SingleSelectMenuExpansionDirection =
  (typeof SingleSelectMenuExpansionDirection)[keyof typeof SingleSelectMenuExpansionDirection];

export const SingleSelectMenuPresentation = {
  CLEAR: 'clear',
  DEFAULT: 'default',
} as const;
export type SingleSelectMenuPresentation =
  (typeof SingleSelectMenuPresentation)[keyof typeof SingleSelectMenuPresentation];

export const SINGLE_SELECT_MENU_MIN_OPTION_COUNT = 2;
export const SINGLE_SELECT_MENU_MAX_OPTION_COUNT = 5;

/**
 * A single selectable option. Options are icon-only: the label is announced
 * to assistive technology and is never drawn as visible text.
 */
export interface SingleSelectMenuOption {
  /** Icon shown for the option. */
  icon: IconSource;

  /** Accessible label. Must not be blank. */
  label: string;

  /**
   * Defaults to false. A disabled option stays focusable and provides press
   * feedback. It can be selected by index, but activating it cannot change
   * the selection or close the menu.
   */
  disabled?: boolean;

  /**
   * Defaults to true. Set to false to show URL icons in their original colors.
   * Inline vectors keep explicit path colors and use white for `currentColor`
   * when tinting is off.
   */
  applyIconTinting?: boolean;

  /** Material for the collapsed trigger when this option is selected. Defaults to DEFAULT. */
  presentation?: SingleSelectMenuPresentation;
}

export interface SingleSelectMenuProps {
  /** Selectable options. Must contain 2 to 5 entries with non-blank labels. */
  options: readonly SingleSelectMenuOption[];

  /**
   * Committed option index, or -1 for no selection. Controlled: pair with
   * `onSelectionChange`. A value other than -1 must be an integer index into
   * `options`. When omitted, the component owns the selection.
   */
  selectedIndex?: number;

  /**
   * Initial uncontrolled index: -1 or an integer index into `options`. Defaults
   * to 0. After options change, an uncontrolled index is clamped to the new
   * list and -1 becomes 0.
   */
  defaultSelectedIndex?: number;

  /**
   * Called exactly once when the user commits a different option, before the
   * menu begins closing. Uncontrolled selection updates in the next React
   * render; controlled selection reflects the value supplied by the parent.
   * Programmatic selection changes never call this.
   */
  onSelectionChange?: (selectedIndex: number) => void;

  /** Shows the active dot on the committed option in the menu. Defaults to true. */
  showSelectionDot?: boolean;

  /** Aligns the popup to the start or end edge of the trigger. Defaults to AUTO. */
  expansionDirection?: SingleSelectMenuExpansionDirection;

  /** Defaults to false. Disabling the whole menu prevents opening and closes it without animation. */
  disabled?: boolean;

  /** Extra class on the root element. */
  className?: string;
}

/**
 * Imperative handle for {@link SingleSelectMenu}.
 */
export interface SingleSelectMenuHandle {
  /**
   * Returns true when opening or when already open. Returns false when disabled,
   * unset, unavailable for display, or too large to fit. Calling during an
   * animated close reverses the transition if placement is unchanged.
   */
  show(): boolean;

  /** Closes without changing selection. Animated by default; pass false to skip the animation. */
  dismiss(animated?: boolean): void;

  /**
   * The root DOM element of the menu, for consumers that need direct access
   * to the underlying element. Null before mount / after unmount.
   */
  getElement(): HTMLDivElement | null;
}
