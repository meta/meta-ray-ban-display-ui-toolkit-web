/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the Apache License, Version 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import {
  forwardRef, memo, useCallback, useEffect, useImperativeHandle,
  useId, useLayoutEffect, useMemo, useRef, useState,
  type FocusEvent, type KeyboardEvent, type SyntheticEvent,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { StaticContainer, type ContainerRootStyle } from '@wearables-ui-toolkit/foundation';
import { State, type InteractionState } from '@wearables-ui-toolkit/foundation/base/Interactions';
import { shouldRetainFocusedInteractableOnBlur } from '@wearables-ui-toolkit/foundation/base/FocusCoordinator';
import {
  FOCUS_NAVIGATION_HANDLED_EVENT, FOCUS_SEARCH_FROM_ORIGIN_EVENT,
  INVALID_FOCUS_DIRECTION_EVENT,
} from '@wearables-ui-toolkit/foundation/base/FocusNavigationEvents';
import { isBackNavigationKey, useTransientBackNavigation } from '@wearables-ui-toolkit/foundation/navigation/BackNavigation';
import { MaterialLibrary } from '@wearables-ui-toolkit/foundation/material/MaterialLibrary';
import { CornerRadius, RoundedRectangleShapeProvider } from '@wearables-ui-toolkit/foundation/material/ShapeProvider';
import { usePrefersReducedMotion } from '@wearables-ui-toolkit/foundation/motion/usePrefersReducedMotion';
import { getTooltipBoundaryRect } from '@wearables-ui-toolkit/foundation/base/TooltipPositioning';
import { useFloatingPortalRoot, getFloatingPortalRootOffset } from '@wearables-ui-toolkit/foundation/portal/FloatingPortalRoot';
import { Button } from './Button';
import type { ButtonHandle } from './Button.types';
import {
  SLOT_SIZE, OPTION_SCALE, FADE_FRACTION,
  clamp01, easeOut, getApertureInsets, getSelectionDotIndex, nextOptionIndex,
  optionRevealOpacity, resolvePopupPosition, revealDuration, revealGeometry, useRevealScales,
} from './private/SingleSelectMenuMotion';
import {
  SINGLE_SELECT_MENU_MAX_OPTION_COUNT, SINGLE_SELECT_MENU_MIN_OPTION_COUNT,
  SingleSelectMenuExpansionDirection, SingleSelectMenuPresentation,
  type SingleSelectMenuHandle, type SingleSelectMenuProps, type SingleSelectMenuOption,
} from './SingleSelectMenu.types';
import styles from './SingleSelectMenu.module.css';

export {
  SINGLE_SELECT_MENU_MAX_OPTION_COUNT, SINGLE_SELECT_MENU_MIN_OPTION_COUNT,
  SingleSelectMenuExpansionDirection, SingleSelectMenuPresentation,
} from './SingleSelectMenu.types';
export type { SingleSelectMenuHandle, SingleSelectMenuOption, SingleSelectMenuProps } from './SingleSelectMenu.types';

const MENU_SHAPE = new RoundedRectangleShapeProvider(CornerRadius.LARGE);
const OPTION_STYLE: ContainerRootStyle = {
  translate: 'calc(var(--uit-container-translation-x) / var(--uit-menu-reveal-scale)) calc(var(--uit-container-translation-y) / var(--uit-menu-reveal-scale))',
};

interface Placement {
  left: number;
  top: number;
  anchorLeft: number;
  anchorTop: number;
  rtl: boolean;
  signature: string;
}

type CloseFocus = 'trigger' | 'none' | 'up' | 'down';

function validateOptions(options: SingleSelectMenuProps['options']): void {
  if (options.length < SINGLE_SELECT_MENU_MIN_OPTION_COUNT || options.length > SINGLE_SELECT_MENU_MAX_OPTION_COUNT) {
    throw new Error(`SingleSelectMenu requires between ${SINGLE_SELECT_MENU_MIN_OPTION_COUNT} and ${SINGLE_SELECT_MENU_MAX_OPTION_COUNT} options`);
  }
  if (options.some(option => option.label.trim().length === 0)) {
    throw new Error('Every option requires an accessible label');
  }
}

function validateIndex(index: number, count: number, prop: string): void {
  if (!Number.isInteger(index) || index < -1 || index >= count) {
    throw new Error(`${prop} must be -1 or identify an option`);
  }
}

function haveSameOptions(
  a: readonly SingleSelectMenuOption[],
  b: readonly SingleSelectMenuOption[],
): boolean {
  return a === b || (a.length === b.length && a.every((option, index) => {
    const next = b[index]!;
    return option.icon === next.icon && option.label === next.label &&
      (option.disabled ?? false) === (next.disabled ?? false) &&
      (option.applyIconTinting ?? true) === (next.applyIconTinting ?? true) &&
      (option.presentation ?? SingleSelectMenuPresentation.DEFAULT) ===
        (next.presentation ?? SingleSelectMenuPresentation.DEFAULT);
  }));
}

function isShown(root: HTMLElement, checkOpacity = true): boolean {
  if (!root.isConnected || root.closest('[inert], [hidden], [aria-hidden="true"]') != null) return false;
  for (let element: HTMLElement | null = root; element != null; element = element.parentElement) {
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || (checkOpacity && Number.parseFloat(style.opacity) === 0)) return false;
  }
  const rect = root.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

const MenuOption = memo(function MenuOption({
  option, selected, indicator, retainFocusPresentation, scale, geometry, translateX, translateY, elementRef, onCommit, onState,
}: {
  option: SingleSelectMenuOption;
  selected: boolean;
  indicator: boolean;
  retainFocusPresentation: boolean;
  scale: number;
  geometry: number;
  translateX: number;
  translateY: number;
  elementRef: (element: HTMLElement | null) => void;
  onCommit: () => void;
  onState: (previous: InteractionState, next: InteractionState) => void;
}) {
  const buttonRef = useRef<ButtonHandle>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const material = useMemo(() => MaterialLibrary.unbounded(), []);
  const presentation = useMemo<InteractionState | undefined>(() => retainFocusPresentation
    ? { state: State.FOCUSED, isDisabled: option.disabled ?? false }
    : undefined, [option.disabled, retainFocusPresentation]);
  useLayoutEffect(() => {
    if (contentRef.current != null) {
      contentRef.current.style.transform = `scale(${1 / scale})`;
      contentRef.current.style.transformOrigin = 'center';
    }
  }, [scale]);
  useLayoutEffect(() => {
    elementRef(buttonRef.current?.getElement() ?? null);
    return () => elementRef(null);
  }, [elementRef]);
  return (
    <div className={styles.slot} style={{
      transform: `translate(${translateX}px, ${translateY}px) scale(${scale})`,
      transformOrigin: 'center',
      ['--uit-menu-reveal-scale' as string]: scale,
      zIndex: selected ? 1 : 0,
      opacity: optionRevealOpacity(selected, geometry),
    }}>
      <Button
        ref={buttonRef}
        icon={option.icon}
        applyIconTinting={option.applyIconTinting ?? true}
        material={material}
        style={OPTION_STYLE}
        width={SLOT_SIZE}
        contentRef={contentRef}
        disabled={option.disabled}
        interactionStateOverride={presentation}
        showIconActiveIndicator={indicator}
        role="radio"
        aria-checked={selected}
        aria-label={option.label}
        onStateChange={onState}
        onClick={onCommit}
      />
    </div>
  );
});

const SingleSelectMenuImpl = forwardRef<SingleSelectMenuHandle, SingleSelectMenuProps>(function SingleSelectMenu({
  options, selectedIndex: selectedIndexProp, defaultSelectedIndex = 0,
  onSelectionChange, showSelectionDot = true,
  expansionDirection = SingleSelectMenuExpansionDirection.AUTO, disabled = false,
  className = '',
}, ref) {
  validateOptions(options);
  if (selectedIndexProp !== undefined) validateIndex(selectedIndexProp, options.length, 'selectedIndex');
  const [internalSelectedIndex, setInternalSelectedIndex] = useState(() => {
    validateIndex(defaultSelectedIndex, options.length, 'defaultSelectedIndex');
    return defaultSelectedIndex;
  });
  const [previousOptions, setPreviousOptions] = useState(options);
  if (!haveSameOptions(previousOptions, options)) {
    setPreviousOptions(options);
    if (selectedIndexProp === undefined) {
      setInternalSelectedIndex(Math.min(Math.max(0, internalSelectedIndex), options.length - 1));
    }
  }
  const selectedIndex = selectedIndexProp ?? internalSelectedIndex;
  const popupId = useId();
  const [popupMounted, setPopupMounted] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const [fraction, setFraction] = useState(0);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [pressedIndices, setPressedIndices] = useState<ReadonlySet<number>>(() => new Set());
  const [announcement, setAnnouncement] = useState<{ id: number; text: string } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const insetRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<ButtonHandle>(null);
  const triggerStateRef = useRef<InteractionState>({ state: State.DEFAULT, isDisabled: disabled });
  const [triggerPresentation, setTriggerPresentation] = useState<InteractionState | undefined>();
  const [closingFocusIndex, setClosingFocusIndex] = useState<number | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLElement | null>>([]);
  const fractionRef = useRef(0);
  const firstFrameRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const animationRef = useRef<{ target: number; token: number } | null>(null);
  const animationTokenRef = useRef(0);
  const mountedRef = useRef(false);
  const desiredRef = useRef(false);
  const generationRef = useRef(0);
  const placementRef = useRef<Placement | null>(null);
  const placementPortalRef = useRef<HTMLElement | null>(null);
  const popupOwnedFocusRef = useRef(false);
  const lastFocusedOptionRef = useRef<number | null>(null);
  const requestedFocusOwnerRef = useRef<Element | null>(null);
  const pendingCancelRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingReturnRef = useRef(false);
  const configRef = useRef({ options, expansionDirection, selectedIndex, disabled });
  configRef.current = { options, expansionDirection, selectedIndex, disabled };
  const portalRoot = useFloatingPortalRoot();
  const reducedMotion = usePrefersReducedMotion();
  const material = useMemo(() => MaterialLibrary.defaultStatic(), []);
  const clearMaterial = useMemo(() => MaterialLibrary.unbounded(), []);
  const geometry = revealGeometry(fraction);
  const scales = useRevealScales(options.length, selectedIndex, geometry);

  const clearPendingCancel = useCallback(() => {
    if (pendingCancelRef.current != null) clearTimeout(pendingCancelRef.current);
    pendingCancelRef.current = null;
  }, []);
  const cancelAnimation = useCallback(() => {
    animationTokenRef.current += 1;
    if (frameRef.current != null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    animationRef.current = null;
  }, []);
  const cancelFirstFrame = useCallback(() => {
    if (firstFrameRef.current != null) cancelAnimationFrame(firstFrameRef.current);
    firstFrameRef.current = null;
  }, []);
  const animateTo = useCallback((target: 0 | 1, animated: boolean, onDone?: () => void) => {
    if (animated && !reducedMotion && animationRef.current?.target === target) return;
    cancelAnimation();
    const token = animationTokenRef.current;
    const from = fractionRef.current;
    if (!animated || reducedMotion || from === target) {
      fractionRef.current = target;
      setFraction(target);
      onDone?.();
      return;
    }
    animationRef.current = { target, token };
    const duration = revealDuration(target, from);
    const start = performance.now();
    const tick = (now: number) => {
      if (animationTokenRef.current !== token) return;
      const linear = clamp01((now - start) / duration);
      const value = linear === 1 ? target : from + (target - from) * easeOut(linear);
      fractionRef.current = value;
      setFraction(value);
      if (linear < 1) frameRef.current = requestAnimationFrame(tick);
      else {
        frameRef.current = null;
        animationRef.current = null;
        onDone?.();
      }
    };
    frameRef.current = requestAnimationFrame(tick);
  }, [cancelAnimation, reducedMotion]);

  const focusTrigger = useCallback(() => {
    const root = rootRef.current;
    if (root != null && isShown(root)) {
      triggerRef.current?.getElement()?.focus({ preventScroll: true });
    }
    setTriggerPresentation(undefined);
  }, []);
  useLayoutEffect(() => {
    if (!popupMounted && pendingReturnRef.current) {
      pendingReturnRef.current = false;
      if (document.activeElement === document.body) focusTrigger();
      else setTriggerPresentation(undefined);
    }
  }, [focusTrigger, popupMounted]);

  const closeMenu = useCallback((animated: boolean, focus: CloseFocus, preservePresentation = true) => {
    if (!mountedRef.current) return;
    clearPendingCancel();
    if (animated && !desiredRef.current && animationRef.current?.target === 0) return;
    cancelFirstFrame();
    const generation = ++generationRef.current;
    desiredRef.current = false;
    setExpanded(false);
    let restore = focus !== 'none';
    const popup = popupRef.current;
    if (!preservePresentation || !restore) setTriggerPresentation(undefined);
    if ((focus === 'up' || focus === 'down') && popup?.contains(document.activeElement)) {
      if (animated && !reducedMotion && fractionRef.current > 0) {
        const index = optionRefs.current.findIndex(element => element?.contains(document.activeElement));
        if (index !== -1) {
          // Install the presentation before focus search fires the option's blur synchronously.
          flushSync(() => setClosingFocusIndex(index));
          if (generationRef.current !== generation) return;
        }
      }
      const origin = rootRef.current;
      const detail = { origin, originRect: origin?.getBoundingClientRect(), excludeRoot: popup, direction: focus, handled: false };
      document.dispatchEvent(new CustomEvent(FOCUS_SEARCH_FROM_ORIGIN_EVENT, { detail, cancelable: true }));
      const active = document.activeElement;
      restore = !detail.handled || active == null || active === document.body || popup.contains(active);
    }
    if (generationRef.current !== generation) return;
    if (restore) setClosingFocusIndex(null);
    else setTriggerPresentation(undefined);
    const finish = () => {
      if (generationRef.current !== generation || desiredRef.current) return;
      pendingReturnRef.current = restore && ((popupRef.current?.contains(document.activeElement) ?? false) || (document.activeElement === document.body && popupOwnedFocusRef.current));
      popupOwnedFocusRef.current = false;
      if (!pendingReturnRef.current) setTriggerPresentation(undefined);
      mountedRef.current = false;
      setPopupMounted(false);
      setClosingFocusIndex(null);
      setPressedIndices(new Set());
      fractionRef.current = 0;
      setFraction(0);
    };
    animateTo(0, animated, finish);
  }, [animateTo, cancelFirstFrame, clearPendingCancel, reducedMotion]);

  const computePlacement = useCallback((): Placement | null => {
    const root = rootRef.current;
    if (root == null || portalRoot == null || !isShown(root) || !isShown(portalRoot)) return null;
    const rect = root.getBoundingClientRect();
    const rtl = getComputedStyle(root).direction === 'rtl';
    const boundary = getTooltipBoundaryRect(root);
    const viewport = window.visualViewport;
    const insets = insetRef.current == null ? null : getComputedStyle(insetRef.current);
    const inset = (value: string | undefined) => Number.parseFloat(value ?? '') || 0;
    const left = Math.max(boundary.left, viewport?.offsetLeft ?? 0) + inset(insets?.paddingLeft);
    const top = Math.max(boundary.top, viewport?.offsetTop ?? 0) + inset(insets?.paddingTop);
    const right = Math.min(boundary.right, (viewport?.offsetLeft ?? 0) + (viewport?.width ?? window.innerWidth)) - inset(insets?.paddingRight);
    const bottom = Math.min(boundary.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight)) - inset(insets?.paddingBottom);
    const width = SLOT_SIZE * options.length;
    const position = resolvePopupPosition(rect, { left, top, right, bottom }, width, rtl, expansionDirection);
    if (position == null) return null;
    const { x, y } = position;
    const offset = getFloatingPortalRootOffset(portalRoot);
    return {
      left: x - offset.left, top: y - offset.top,
      anchorLeft: rect.left - x, anchorTop: rect.top - y, rtl,
      signature: JSON.stringify([rect.left, rect.top, rect.width, rect.height, left, top, right, bottom, rtl, offset.left, offset.top]),
    };
  }, [expansionDirection, options.length, portalRoot]);

  const openMenu = useCallback((): boolean => {
    if (configRef.current.disabled || configRef.current.selectedIndex === -1) return false;
    const nextPlacement = computePlacement();
    if (nextPlacement == null) return false;
    clearPendingCancel();
    const reuse = mountedRef.current && placementPortalRef.current === portalRoot &&
      placementRef.current?.signature === nextPlacement.signature;
    if (reuse && desiredRef.current) return true;
    if (!reuse && mountedRef.current) closeMenu(false, 'none');

    setTriggerPresentation(previous => previous ?? triggerStateRef.current);
    const generation = ++generationRef.current;
    desiredRef.current = true;
    pendingReturnRef.current = false;
    setExpanded(true);
    if (!reuse || !popupRef.current?.contains(document.activeElement)) {
      requestedFocusOwnerRef.current = document.activeElement;
      setFocusRequest(generation);
    } else {
      setClosingFocusIndex(null);
    }
    if (reuse) {
      if (firstFrameRef.current == null) animateTo(1, true);
    } else {
      lastFocusedOptionRef.current = null;
      placementPortalRef.current = portalRoot;
      placementRef.current = nextPlacement;
      setPlacement(nextPlacement);
      fractionRef.current = 0;
      setFraction(0);
      mountedRef.current = true;
      setPopupMounted(true);
    }
    return true;
  }, [animateTo, clearPendingCancel, closeMenu, computePlacement, portalRoot]);

  useLayoutEffect(() => {
    if (!popupMounted || !desiredRef.current || generationRef.current !== focusRequest) return;
    const active = document.activeElement;
    if (!popupRef.current?.contains(active)) {
      if (active !== requestedFocusOwnerRef.current && active !== document.body) {
        closeMenu(false, 'none');
        return;
      }
      optionRefs.current[lastFocusedOptionRef.current ?? configRef.current.selectedIndex]?.focus({ preventScroll: true });
    }
    setClosingFocusIndex(null);
    if (reducedMotion) {
      cancelFirstFrame();
      animateTo(1, false);
    } else if (fractionRef.current === 0 && animationRef.current == null && firstFrameRef.current == null) {
      // This frame stays transparent. The reveal's first tick runs on the next frame.
      firstFrameRef.current = requestAnimationFrame(() => {
        firstFrameRef.current = null;
        if (desiredRef.current) animateTo(1, true);
      });
    }
  }, [animateTo, cancelFirstFrame, closeMenu, focusRequest, popupMounted, reducedMotion]);

  const handleHistoryBack = useCallback(() => {
    if (mountedRef.current && desiredRef.current) closeMenu(true, 'trigger');
    return true;
  }, [closeMenu]);
  useTransientBackNavigation(
    popupMounted ? handleHistoryBack : undefined,
    triggerRef.current?.getElement(),
    { focusRootRef: popupRef, handleEscape: false, priority: 1, restoreFocus: false },
  );

  const commit = useCallback((index: number) => {
    const config = configRef.current;
    const option = config.options[index];
    if (!desiredRef.current || !mountedRef.current || option == null || option.disabled || config.disabled) return;
    clearPendingCancel();
    const generation = generationRef.current;
    desiredRef.current = false;
    const changed = index !== config.selectedIndex;
    if (changed && selectedIndexProp === undefined) setInternalSelectedIndex(index);
    setAnnouncement(previous => ({ id: (previous?.id ?? 0) + 1, text: `${option.label} selected` }));
    try {
      if (changed) onSelectionChange?.(index);
    } finally {
      if (generationRef.current === generation && !desiredRef.current) closeMenu(true, 'trigger');
    }
  }, [clearPendingCancel, closeMenu, onSelectionChange, selectedIndexProp]);

  useImperativeHandle(ref, () => ({
    show: openMenu,
    dismiss: (animated = true) => closeMenu(animated, 'trigger'),
    getElement: () => rootRef.current,
  }), [closeMenu, openMenu]);

  const previousConfigRef = useRef({ options, expansionDirection, disabled });
  useLayoutEffect(() => {
    const previous = previousConfigRef.current;
    previousConfigRef.current = { options, expansionDirection, disabled };
    if (mountedRef.current && (
      !haveSameOptions(previous.options, options) || previous.expansionDirection !== expansionDirection ||
      previous.disabled !== disabled || selectedIndex === -1
    )) {
      closeMenu(false, 'trigger', false);
    }
  }, [closeMenu, disabled, expansionDirection, options, selectedIndex]);

  useEffect(() => {
    if (!popupMounted) return;
    let geometryFrame: number | null = null;
    const checkGeometry = () => {
      geometryFrame = null;
      if (placementPortalRef.current !== portalRoot || computePlacement()?.signature !== placementRef.current?.signature) closeMenu(false, 'trigger', false);
      else geometryFrame = requestAnimationFrame(checkGeometry);
    };
    geometryFrame = requestAnimationFrame(checkGeometry);
    const checkNow = () => {
      if (placementPortalRef.current !== portalRoot || computePlacement()?.signature !== placementRef.current?.signature) closeMenu(false, 'trigger', false);
    };
    const handleOutside = (event: globalThis.PointerEvent) => {
      if (desiredRef.current && event.target instanceof Node && !rootRef.current?.contains(event.target) && !popupRef.current?.contains(event.target)) closeMenu(false, 'none');
    };
    const handleWindowBlur = () => closeMenu(false, 'none');
    const handleVisibility = () => { if (document.hidden) closeMenu(false, 'none'); };
    document.addEventListener('pointerdown', handleOutside, true);
    document.addEventListener('scroll', checkNow, true);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('resize', checkNow);
    window.addEventListener('blur', handleWindowBlur);
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', checkNow);
    viewport?.addEventListener('scroll', checkNow);
    return () => {
      if (geometryFrame != null) cancelAnimationFrame(geometryFrame);
      document.removeEventListener('pointerdown', handleOutside, true);
      document.removeEventListener('scroll', checkNow, true);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('resize', checkNow);
      window.removeEventListener('blur', handleWindowBlur);
      viewport?.removeEventListener('resize', checkNow);
      viewport?.removeEventListener('scroll', checkNow);
    };
  }, [closeMenu, computePlacement, popupMounted, portalRoot]);
  useEffect(() => () => {
    generationRef.current += 1;
    mountedRef.current = false;
    desiredRef.current = false;
    clearPendingCancel();
    cancelFirstFrame();
    cancelAnimation();
  }, [cancelAnimation, cancelFirstFrame, clearPendingCancel]);

  const optionCount = options.length;
  const rtl = placement?.rtl ?? false;
  const physicalIndices = useMemo(() => Array.from({ length: optionCount }, (_, index) =>
    rtl ? optionCount - 1 - index : index,
  ), [optionCount, rtl]);
  const elementSetters = useMemo(() => Array.from({ length: optionCount }, (_, index) => (element: HTMLElement | null) => { optionRefs.current[index] = element; }), [optionCount]);
  const stateHandlers = useMemo(() => Array.from({ length: optionCount }, (_, index) => (_: InteractionState, next: InteractionState) => {
    setPressedIndices(previous => {
      const pressed = next.state === State.PRESSED;
      if (previous.has(index) === pressed) return previous;
      const updated = new Set(previous);
      if (pressed) updated.add(index);
      else updated.delete(index);
      return updated;
    });
  }), [optionCount]);
  const commits = useMemo(() => Array.from({ length: optionCount }, (_, index) => () => commit(index)), [commit, optionCount]);

  const blockClosingInput = useCallback((event: SyntheticEvent): boolean => {
    if (desiredRef.current) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }, []);
  const handlePopupKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (blockClosingInput(event)) return;
    if (isBackNavigationKey(event) || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault(); event.stopPropagation(); return;
    }
    const current = optionRefs.current.findIndex(element => element?.contains(document.activeElement));
    if (current < 0) return;
    let next: number;
    let direction: 'left' | 'right' | undefined;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      direction = event.key === 'ArrowRight' ? 'right' : 'left';
      next = nextOptionIndex(current, optionCount, direction === 'right' ? 1 : -1, rtl);
    } else if (event.key === 'Tab') {
      next = nextOptionIndex(current, optionCount, event.shiftKey ? -1 : 1, false);
    } else return;
    event.preventDefault(); event.stopPropagation();
    const element = optionRefs.current[current];
    const target = optionRefs.current[next];
    if (target != null && target !== element) {
      element?.dispatchEvent(new CustomEvent(FOCUS_NAVIGATION_HANDLED_EVENT));
      target.focus({ preventScroll: true });
    } else if (direction != null) {
      element?.dispatchEvent(new CustomEvent(INVALID_FOCUS_DIRECTION_EVENT, { detail: { direction } }));
    }
  }, [blockClosingInput, optionCount, rtl]);
  const handlePopupKeyUp = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (blockClosingInput(event)) return;
    if (!isBackNavigationKey(event) && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const cancelled = event.defaultPrevented;
    event.preventDefault(); event.stopPropagation();
    if (cancelled || !desiredRef.current) return;
    clearPendingCancel();
    const generation = generationRef.current;
    const focus: CloseFocus = event.key === 'ArrowUp' ? 'up' : event.key === 'ArrowDown' ? 'down' : 'trigger';
    pendingCancelRef.current = setTimeout(() => {
      pendingCancelRef.current = null;
      if (generationRef.current === generation && desiredRef.current && popupRef.current?.contains(document.activeElement)) closeMenu(true, focus);
    }, 0);
  }, [blockClosingInput, clearPendingCancel, closeMenu]);
  const handleBlur = useCallback((event: FocusEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Node) || !popupRef.current?.contains(event.target)) return;
    if (event.relatedTarget instanceof Node && popupRef.current?.contains(event.relatedTarget)) return;
    const blurredElement = event.target instanceof HTMLElement ? event.target : null;
    if (desiredRef.current && blurredElement != null && isShown(blurredElement, false) &&
        shouldRetainFocusedInteractableOnBlur(blurredElement, event.relatedTarget)) {
      const generation = generationRef.current;
      queueMicrotask(() => {
        if (generationRef.current !== generation || !desiredRef.current ||
            popupRef.current?.contains(document.activeElement)) return;
        if (!isShown(blurredElement, false) ||
            !shouldRetainFocusedInteractableOnBlur(blurredElement, document.activeElement)) {
          closeMenu(false, 'none');
        }
      });
      return;
    }
    if (event.relatedTarget != null) {
      popupOwnedFocusRef.current = false;
      setTriggerPresentation(undefined);
    }
    if (!desiredRef.current) return;
    clearPendingCancel();
    closeMenu(false, 'none');
  }, [clearPendingCancel, closeMenu]);

  const selectedOption = options[selectedIndex];
  const alpha = clamp01(fraction / FADE_FRACTION);
  useLayoutEffect(() => {
    if (popupMounted && alpha === 1) {
      setTriggerPresentation(previous => previous != null && previous.state !== State.FOCUSED
        ? { state: State.FOCUSED, isDisabled: previous.isDisabled }
        : previous);
    }
  }, [alpha, popupMounted]);
  const dotIndex = getSelectionDotIndex(options, selectedIndex, pressedIndices, showSelectionDot);
  const offset = getFloatingPortalRootOffset(portalRoot);
  const fullWidth = optionCount * SLOT_SIZE;
  return (
    <div ref={rootRef} className={`${styles.root} ${className}`.trim()}>
      <div ref={insetRef} className={styles.insetProbe} aria-hidden="true" />
      <div inert={popupMounted} aria-hidden={popupMounted || undefined} style={{ opacity: popupMounted ? 1 - alpha : 1 }}>
        <Button
          ref={triggerRef}
          icon={selectedOption?.icon}
          applyIconTinting={selectedOption?.applyIconTinting ?? true}
          material={selectedOption?.presentation === SingleSelectMenuPresentation.CLEAR ? clearMaterial : undefined}
          width={SLOT_SIZE}
          disabled={disabled}
          focusable={!popupMounted}
          interactionStateOverride={triggerPresentation}
          onStateChange={(_, next) => { triggerStateRef.current = next; }}
          aria-label={selectedOption == null ? 'Selection menu' : `${selectedOption.label}, selection menu`}
          aria-expanded={expanded}
          aria-controls={popupMounted ? popupId : undefined}
          aria-disabled={disabled || selectedOption == null || undefined}
          onClick={() => { if (!desiredRef.current) openMenu(); }}
        />
      </div>
      {popupMounted && placement != null && portalRoot != null && createPortal(
        <div
          key={placement.signature}
          id={popupId}
          ref={popupRef}
          className={styles.popup}
          style={{
            position: offset.position, left: placement.left, top: placement.top,
            width: fullWidth, opacity: alpha,
            pointerEvents: expanded ? undefined : 'none',
            clipPath: `inset(${getApertureInsets(placement.anchorLeft, placement.anchorTop, fullWidth, geometry).map(inset => `${inset}px`).join(' ')} round var(--uit-corner-radius-large))`,
          }}
          dir={placement.rtl ? 'rtl' : 'ltr'}
          role="radiogroup"
          aria-label="Select an option"
          data-uit-focus-popup-root="true"
          onKeyDownCapture={handlePopupKeyDown}
          onKeyUpCapture={handlePopupKeyUp}
          onPointerDownCapture={blockClosingInput}
          onPointerUpCapture={blockClosingInput}
          onClickCapture={blockClosingInput}
          onFocusCapture={event => {
            popupOwnedFocusRef.current = true;
            const index = optionRefs.current.findIndex(element => element?.contains(event.target));
            if (index !== -1) lastFocusedOptionRef.current = index;
          }}
          onBlurCapture={handleBlur}
        >
          <StaticContainer width={fullWidth} height={SLOT_SIZE} material={material} shapeProvider={MENU_SHAPE} contentClip="none" contentClassName={styles.row} contentStyle={{ direction: 'ltr' }}>
            {physicalIndices.map((index, position) => (
              <MenuOption
                key={index}
                option={options[index]!}
                selected={index === selectedIndex}
                indicator={index === dotIndex}
                retainFocusPresentation={index === closingFocusIndex}
                scale={scales[index] ?? OPTION_SCALE}
                geometry={geometry}
                translateX={(placement.anchorLeft - position * SLOT_SIZE) * (1 - geometry)}
                translateY={placement.anchorTop * (1 - geometry)}
                elementRef={elementSetters[index]!}
                onState={stateHandlers[index]!}
                onCommit={commits[index]!}
              />
            ))}
          </StaticContainer>
        </div>, portalRoot,
      )}
      <div aria-live="polite" aria-atomic="true" className={styles.visuallyHidden}>
        {announcement != null && <span key={announcement.id}>{announcement.text}</span>}
      </div>
    </div>
  );
});

export const SingleSelectMenu = memo(SingleSelectMenuImpl);
