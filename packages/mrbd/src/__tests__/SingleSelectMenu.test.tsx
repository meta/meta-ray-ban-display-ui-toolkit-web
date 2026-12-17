/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the Apache License, Version 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import { createRef, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App } from '@wearables-ui-toolkit/foundation/app/App';
import { useTransientBackNavigation } from '@wearables-ui-toolkit/foundation/navigation/BackNavigation';
import { shouldRetainFocusedInteractableOnBlur } from '@wearables-ui-toolkit/foundation/base/FocusCoordinator';
import { FastScrollTracker } from '@wearables-ui-toolkit/foundation/base/InteractableFastScrollTracker';
import { MaterialLibrary } from '@wearables-ui-toolkit/foundation/material/MaterialLibrary';
import { NoOpContainerMaterialLayer } from '@wearables-ui-toolkit/foundation/material/layers/NoOpContainerMaterialLayer';
import { Container } from '@wearables-ui-toolkit/foundation/components/Container';
import { Button, type ButtonHandle } from '../mrbd/ui/Button';
import { FocusNavigationProvider } from '@wearables-ui-toolkit/foundation/navigation/FocusNavigationProvider';
import { FloatingPortalRootProvider } from '@wearables-ui-toolkit/foundation/portal/FloatingPortalRoot';
import { INVALID_FOCUS_DIRECTION_EVENT } from '@wearables-ui-toolkit/foundation/base/FocusNavigationEvents';
import {
  SingleSelectMenu, SingleSelectMenuExpansionDirection,
  type SingleSelectMenuHandle, type SingleSelectMenuOption, type SingleSelectMenuProps,
} from '../mrbd/ui/SingleSelectMenu';
import { SingleSelectMenuPresentation } from '../mrbd/ui/SingleSelectMenu.types';
import {
  getApertureInsets, getSelectionDotIndex, nextOptionIndex, optionRevealOpacity,
  resolvePopupPosition, revealDuration, SLOT_SIZE,
} from '../mrbd/ui/private/SingleSelectMenuMotion';
import { TEST_ICON } from './helpers/testIcon';

const OPTIONS: readonly SingleSelectMenuOption[] = [
  { icon: TEST_ICON, label: 'Alpha' },
  { icon: TEST_ICON, label: 'Beta' },
  { icon: TEST_ICON, label: 'Gamma', disabled: true },
  { icon: TEST_ICON, label: 'Delta', applyIconTinting: false },
  { icon: TEST_ICON, label: 'Epsilon', presentation: SingleSelectMenuPresentation.CLEAR },
];
const POPUP_SCALE = 72 / 88;
let now: number;
let nextFrame: number;
let frames: Map<number, FrameRequestCallback>;

function frame(time: number) {
  act(() => {
    const elapsed = time - now;
    now = time;
    vi.advanceTimersByTime(elapsed);
    const scheduled = [...frames.values()];
    frames.clear();
    scheduled.forEach(callback => callback(time));
  });
}
function timers() { act(() => vi.advanceTimersByTime(0)); }
function down(key: string, repeat = false) {
  fireEvent.keyDown(document.activeElement!, { key, repeat });
}
function up(key: string) { fireEvent.keyUp(document.activeElement!, { key }); }
function press(key: string) { down(key); up(key); }
function trigger() { return screen.getByRole('button', { name: /selection menu/i }); }
function radio(label: string) { return screen.getByRole('radio', { name: label }); }
function scale(element: HTMLElement): number {
  const value = element.style.transform.match(/scale\(([^,)]+)/)?.[1];
  expect(value).toBeDefined();
  return Number(value);
}
function content(element: HTMLElement): HTMLElement {
  const host = element.querySelector<HTMLElement>('[class*="contentViewContainer"]');
  expect(host).not.toBeNull();
  return host!;
}
function indicator(element: HTMLElement): HTMLElement {
  const dot = element.querySelector<HTMLElement>('[class*="iconIndicator"]');
  expect(dot).not.toBeNull();
  return dot!;
}
function slot(element: HTMLElement): HTMLElement { return element.parentElement!; }
function composedOptionScale(element: HTMLElement): number {
  return scale(slot(element)) * scale(element);
}
function translation(element: HTMLElement): [number, number] {
  const match = element.style.transform.match(/translate\(([-.\d]+)px, ([-.\d]+)px\)/);
  expect(match).not.toBeNull();
  return [Number(match![1]), Number(match![2])];
}
function Layout({ children, rtl = false }: { children: ReactNode; rtl?: boolean }) {
  const scope = useRef<HTMLDivElement>(null);
  return (
    <div ref={scope} data-rect="0,0,600,600">
      <FocusNavigationProvider containerRef={scope}>
        <button data-rect="100,50,88,88">Above</button>
        <div data-testid="anchor" data-rect={rtl ? '400,200,88,88' : '100,200,88,88'} dir={rtl ? 'rtl' : 'ltr'}>{children}</div>
        <button data-rect="100,400,88,88">Below</button>
      </FocusNavigationProvider>
    </div>
  );
}
function fixture(props: Partial<SingleSelectMenuProps> = {}, rtl = false) {
  const handle = createRef<SingleSelectMenuHandle>();
  const result = render(<Layout rtl={rtl}><SingleSelectMenu ref={handle} options={OPTIONS} {...props} /></Layout>);
  return { ...result, handle };
}
function open(armReveal = true) {
  act(() => trigger().focus());
  press('Enter');
  expect(screen.getByRole('radiogroup')).toBeInTheDocument();
  if (armReveal) frame(now);
}
function settledOpen() { open(); frame(now + 1000); }
function close() { press('Escape'); timers(); frame(now + 1000); }

function appHostFixture(count: number, sibling?: ReactNode) {
  const handle = createRef<SingleSelectMenuHandle>();
  const changed = vi.fn();
  const options = OPTIONS.slice(0, count);
  const tree = (nextOptions = options) => <div data-rect="0,0,600,600"><App>
    {sibling}
    <div data-rect="100,50,88,88"><Button title="Page toggle" alwaysShowText /></div>
    <div data-rect="100,200,88,88"><SingleSelectMenu ref={handle} options={nextOptions} defaultSelectedIndex={count - 1} onSelectionChange={changed} /></div>
    <div data-rect="100,400,88,88"><Button title="Other owner" alwaysShowText /></div>
    <button data-rect="200,400,88,88">Plain owner</button>
    <div tabIndex={-1} role="region" data-testid="foreign-structure">Other region</div>
  </App></div>;
  return { ...render(tree()), handle, changed, options, tree };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(1000);
  FastScrollTracker.reset();
  vi.stubGlobal('innerWidth', 600);
  vi.stubGlobal('innerHeight', 600);
  now = 0;
  nextFrame = 0;
  frames = new Map();
  vi.spyOn(window.history, 'back').mockImplementation(() => {});
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
    const values = this.closest('[data-rect]')?.getAttribute('data-rect')?.split(',').map(Number) ?? [0, 0, 88, 88];
    return new DOMRect(values[0], values[1], values[2], values[3]);
  });
  const getStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => {
    const style = getStyle(element);
    if (!style.direction) Object.defineProperty(style, 'direction', { value: element.closest('[dir]')?.getAttribute('dir') ?? 'ltr' });
    return style;
  });
});
afterEach(() => {
  cleanup();
  act(() => vi.runOnlyPendingTimers());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('preserves a new popup when application capture predates the first toolkit owner', async () => {
  let setSharedEnabled: (value: boolean) => void = () => {};
  function SharedOwner() {
    const [enabled, setEnabled] = useState(true);
    setSharedEnabled = setEnabled;
    useTransientBackNavigation(enabled ? () => true : undefined, null, { restoreFocus: false });
    return null;
  }
  let view: ReturnType<typeof appHostFixture>;
  let newlyRegistered: HTMLElement | null = null;
  const earlyApplicationCapture = () => {
    flushSync(() => view.handle.current!.show());
    newlyRegistered = screen.getByRole('radiogroup');
  };
  window.addEventListener('popstate', earlyApplicationCapture, { capture: true, once: true });
  view = appHostFixture(2, <SharedOwner />); // first transient owner in this isolated test file
  try {
    act(() => window.dispatchEvent(new Event('blur')));
    act(() => setSharedEnabled(false)); timers();
    expect(window.history.back).toHaveBeenCalled();
    act(() => window.dispatchEvent(new Event('focus')));
    const routeState = { ...window.history.state }; delete routeState.__uitTransientBackEntry;
    window.history.replaceState(routeState, '', window.location.href);
    act(() => window.dispatchEvent(new PopStateEvent('popstate', { state: routeState })));
    timers(); frame(now + 245);
    expect(newlyRegistered).not.toBeNull();
    expect(screen.getByRole('radiogroup')).toBe(newlyRegistered);
    const focused = radio('Beta');
    await act(async () => { focused.blur(); });
    expect(focused).toHaveFocus();
    const backState = { ...window.history.state }; delete backState.__uitTransientBackEntry;
    window.history.replaceState(backState, '', window.location.href);
    act(() => window.dispatchEvent(new PopStateEvent('popstate', { state: backState })));
    frame(now + 150); timers();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveFocus();
  } finally {
    window.removeEventListener('popstate', earlyApplicationCapture, true);
    view.unmount();
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('focus'));
  }
});

describe('SingleSelectMenu configuration', () => {
  it.each([2, 3, 4, 5])('accepts %i options and selects the first by default', count => {
    fixture({ options: OPTIONS.slice(0, count) });
    expect(trigger()).toHaveAttribute('aria-label', 'Alpha, selection menu');
    settledOpen();
    expect(screen.getAllByRole('radio')).toHaveLength(count);
    expect(radio('Alpha')).toHaveAttribute('aria-checked', 'true');
  });
  it('rejects invalid counts and blank labels', () => {
    expect(() => fixture({ options: OPTIONS.slice(0, 1) })).toThrow(/between 2 and 5/);
    expect(() => fixture({ options: [...OPTIONS, OPTIONS[0]!] })).toThrow(/between 2 and 5/);
    expect(() => fixture({ options: [OPTIONS[0]!, { icon: TEST_ICON, label: ' ' }] })).toThrow(/accessible label/);
  });
  it.each(['selectedIndex', 'defaultSelectedIndex'] as const)('rejects invalid %s on mount', prop => {
    for (const invalid of [-2, 0.5, OPTIONS.length, NaN, Infinity]) {
      expect(() => fixture({ [prop]: invalid })).toThrow(new RegExp(prop));
    }
  });
  it('throws when a controlled selection no longer fits the new options', () => {
    const { rerender } = fixture({ selectedIndex: 4 });
    expect(() => rerender(<Layout><SingleSelectMenu options={OPTIONS.slice(0, 2)} selectedIndex={4} /></Layout>)).toThrow(/selectedIndex/);
  });
  it.each(['selectedIndex', 'defaultSelectedIndex'] as const)('renders no icon and refuses opening when %s is -1', prop => {
    const changed = vi.fn();
    const { handle } = fixture({ [prop]: -1, onSelectionChange: changed });
    expect(trigger()).toHaveAttribute('aria-label', 'Selection menu');
    expect(trigger()).toHaveAttribute('aria-disabled', 'true');
    expect(trigger().querySelector('[class*="iconContent"]')).toBeNull();
    expect(handle.current!.show()).toBe(false);
    fireEvent.click(trigger());
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(changed).not.toHaveBeenCalled();
  });
  it('clears an open controlled selection without committing', () => {
    const changed = vi.fn();
    const { rerender } = fixture({ selectedIndex: 4, onSelectionChange: changed });
    settledOpen();
    rerender(<Layout><SingleSelectMenu options={OPTIONS} selectedIndex={-1} onSelectionChange={changed} /></Layout>);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveAccessibleName('Selection menu');
    expect(changed).not.toHaveBeenCalled();
  });
  it.each([[4, 'Beta'], [-1, 'Alpha']] as const)('clamps an uncontrolled selection of %i on replacement and does not revive it when growing', (index, label) => {
    const changed = vi.fn();
    const tree = (options: readonly SingleSelectMenuOption[]) => <Layout><SingleSelectMenu options={options} defaultSelectedIndex={index} onSelectionChange={changed} /></Layout>;
    const { rerender } = render(tree(OPTIONS));
    if (index !== -1) settledOpen();
    else {
      rerender(tree(OPTIONS.map(option => ({ ...option }))));
      expect(trigger()).toHaveAccessibleName('Selection menu');
    }
    rerender(tree(OPTIONS.slice(0, 2)));
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveAccessibleName(`${label}, selection menu`);
    rerender(tree(OPTIONS));
    expect(trigger()).toHaveAccessibleName(`${label}, selection menu`);
    settledOpen();
    expect(radio(label)).toHaveFocus();
    expect(changed).not.toHaveBeenCalled();
  });
  it('reflects programmatic selection silently and preserves controlled selection on commit', () => {
    const changed = vi.fn();
    const view = fixture({ selectedIndex: 0, onSelectionChange: changed });
    view.rerender(<Layout><SingleSelectMenu options={OPTIONS} selectedIndex={1} onSelectionChange={changed} /></Layout>);
    expect(trigger()).toHaveAttribute('aria-label', 'Beta, selection menu');
    expect(changed).not.toHaveBeenCalled();
    settledOpen();
    down('ArrowLeft'); up('ArrowLeft'); press('Enter'); frame(now + 1000);
    expect(changed.mock.calls).toEqual([[0]]);
    expect(trigger()).toHaveAttribute('aria-label', 'Beta, selection menu');
  });
  it('preserves the selected option’s untinted URL icon in the trigger and popup', () => {
    const icon = '/icons/test-icon.svg';
    fixture({ options: [OPTIONS[0]!, { icon, label: 'Beta', applyIconTinting: false }], selectedIndex: 1 });
    expect(trigger().querySelector('img')).toHaveAttribute('src', icon);
    settledOpen();
    expect(radio('Beta').querySelector('img')).toHaveAttribute('src', icon);
  });
  it('uses clear collapsed material only for the selected presentation', () => {
    const clear = MaterialLibrary.unbounded();
    const attach = vi.spyOn(clear, 'attachToHost');
    vi.spyOn(MaterialLibrary, 'unbounded').mockReturnValueOnce(clear);
    fixture({ selectedIndex: 4 });
    expect(attach).toHaveBeenCalledTimes(1);
    expect(clear.getBackgroundLayers().find(layer => layer.id === 'idle-material')).toBeInstanceOf(NoOpContainerMaterialLayer);
    act(() => trigger().focus()); frame(1000);
    expect(clear.getCurrentState()).toBe('focused');
    settledOpen();
    expect(radio('Epsilon')).toHaveFocus();
    expect(composedOptionScale(radio('Epsilon'))).toBeCloseTo(POPUP_SCALE, 6);
    close();
    expect(trigger()).toHaveFocus();
  });
});

describe('SingleSelectMenu DPAD ownership', () => {
  it('consumes actual history Back at the same URL before route history and returns focus', async () => {
    const originalURL = window.location.href;
    window.history.pushState({ idx: 41 }, '', '/previous');
    window.history.pushState({ idx: 42 }, '', '/selection');
    const routeEscapes: unknown[] = [];
    const routeListener = (event: PopStateEvent) => { if (event.state?.idx !== 42) routeEscapes.push(event.state); };
    window.addEventListener('popstate', routeListener);
    fixture(); settledOpen();
    expect(window.history.state.idx).toBe(42);
    expect(window.history.state.__uitTransientBackEntry).toEqual(expect.any(String));
    vi.mocked(window.history.back).mockRestore();
    let traversed = false;
    window.addEventListener('popstate', () => { traversed = true; }, { once: true });
    await act(async () => {
      window.history.back();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(traversed).toBe(true);
    frame(now + 150);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(window.history.state.__uitTransientBackEntry).toBeUndefined();
    expect(window.location.pathname).toBe('/selection');
    expect(window.history.state.idx).toBe(42);
    expect(routeEscapes).toEqual([]);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveFocus();
    window.removeEventListener('popstate', routeListener);
    vi.spyOn(window.history, 'back').mockImplementation(() => {});
    window.history.replaceState({}, '', originalURL);
  });
  it.each(['Escape', 'Backspace', 'BrowserBack', 'GoBack'])('owns %s without keydown/repeat cancellation or route escape', key => {
    fixture(); settledOpen();
    down(key); down(key, true); frame(now + 33);
    expect(radio('Alpha')).toHaveFocus();
    expect(screen.getByRole('radiogroup')).toBeInTheDocument();
    up(key); timers(); frame(now + 150);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveFocus();
  });
  it.each([33, 200])('preserves outgoing stock Button material and scale at the first fade after a %ims center press', pressDuration => {
    const materials = vi.spyOn(MaterialLibrary, 'button');
    const handle = createRef<SingleSelectMenuHandle>();
    const tree = (state: 'default' | 'focused' | 'pressed') => <Layout><SingleSelectMenu ref={handle} options={OPTIONS} /><Button icon={TEST_ICON} width={88} aria-label="Stock reference" interactive={false} interactionStateOverride={{ state, isDisabled: false }} /></Layout>;
    const view = render(tree('default'));
    const outgoing = trigger();
    const reference = screen.getByRole('button', { name: 'Stock reference' });
    const material = materials.mock.results[0]!.value;
    act(() => outgoing.focus()); view.rerender(tree('focused')); frame(1000);
    down('Enter'); view.rerender(tree('pressed')); frame(now + pressDuration);
    const releasedState = pressDuration < 120 ? 'pressed' : 'focused';
    up('Enter'); view.rerender(tree(releasedState));
    const openingTime = now;
    frame(openingTime + 33);
    expect(radio('Alpha')).toHaveFocus();
    expect(outgoing.closest('[inert]')).not.toBeNull();
    expect(Number(outgoing.parentElement!.style.opacity)).toBe(1);
    expect(material.getCurrentState()).toBe(releasedState);
    expect(scale(outgoing)).toBeCloseTo(scale(reference), 8);
    frame(openingTime + 66);
    expect(Number(outgoing.parentElement!.style.opacity)).toBeCloseTo(1 - 0.768101201, 6);
    frame(openingTime + 100);
    expect(material.getCurrentState()).toBe('focused');
    frame(openingTime + 1000);
    expect(material.getCurrentState()).toBe('focused');
    expect(scale(outgoing)).toBe(1);
  });
  it.each(['Escape', 'Enter', 'dismiss'])('keeps focused trigger material/88px underlay through %s closing and actual return', action => {
    vi.spyOn(FastScrollTracker, 'isCurrentlyFastScrolling', 'get').mockReturnValue(false);
    const materialFactory = vi.spyOn(MaterialLibrary, 'button');
    const { handle } = fixture(); settledOpen();
    const underlay = document.querySelector<HTMLElement>('[aria-controls]')!;
    const material = materialFactory.mock.results[0]!.value;
    expect(material.getCurrentState()).toBe('focused');
    expect(scale(underlay) * 88).toBe(88);
    const started = now;
    if (action === 'dismiss') act(() => handle.current!.dismiss());
    else press(action);
    timers();
    for (const offset of [0, 33, 67, 100, 133]) {
      frame(started + offset);
      expect(screen.getByRole('radiogroup')).toBeInTheDocument();
      expect(material.getCurrentState()).toBe('focused');
      expect(scale(underlay) * 88).toBe(88);
      expect(underlay.closest('[inert]')).not.toBeNull();
    }
    frame(started + 150);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(underlay).toHaveFocus();
    expect(material.getCurrentState()).toBe('focused');
    expect(scale(underlay) * 88).toBe(88);
    frame(now + 200);
    expect(scale(underlay) * 88).toBe(88);
  });
  it('releases hidden visual ownership on a vertical handoff and stays idle at retirement', () => {
    vi.spyOn(FastScrollTracker, 'isCurrentlyFastScrolling', 'get').mockReturnValue(false);
    const materials = vi.spyOn(MaterialLibrary, 'button'); fixture(); settledOpen();
    const underlay = document.querySelector<HTMLElement>('[aria-controls]')!;
    const material = materials.mock.results[0]!.value;
    press('ArrowDown'); timers();
    expect(screen.getByRole('button', { name: 'Below' })).toHaveFocus();
    expect(material.getCurrentState()).toBe('default');
    expect(scale(underlay) * 88).toBe(72);
    frame(now + 150);
    expect(screen.getByRole('button', { name: 'Below' })).toHaveFocus();
    expect(scale(underlay) * 88).toBe(72);
  });
  it.each([['ArrowUp', 'Above'], ['ArrowDown', 'Below']])('keeps the exiting option visually focused during %s conceal without retaining input', (key, destinationName) => {
    const unbounded = vi.spyOn(MaterialLibrary, 'unbounded');
    const onSelectionChange = vi.fn();
    fixture({ options: OPTIONS.slice(0, 2), onSelectionChange }); settledOpen();
    press('ArrowRight'); frame(now + 200);
    const exiting = radio('Beta');
    const popup = screen.getByRole('radiogroup');
    const destination = screen.getByRole('button', { name: destinationName });
    const material = unbounded.mock.results[2]!.value;
    const transition = vi.spyOn(material, 'setState');
    expect(exiting).toHaveFocus();
    expect(material.getCurrentState()).toBe('focused');

    press(key); timers();
    expect(destination).toHaveFocus();
    expect(exiting).not.toHaveFocus();
    fireEvent.click(exiting);
    expect(onSelectionChange).not.toHaveBeenCalled();
    frame(now + 16);
    expect(popup).toBeInTheDocument();
    expect(Number(slot(exiting).style.opacity)).toBeGreaterThan(0);
    expect(material.getCurrentState()).toBe('focused');
    expect(transition).not.toHaveBeenCalled();
    frame(now + 134);
    expect(popup).not.toBeInTheDocument();
    expect(destination).toHaveFocus();
  });
  it('releases retained trigger visuals when a newer owner takes focus during normal closing', () => {
    fixture(); settledOpen();
    const underlay = document.querySelector<HTMLElement>('[aria-controls]')!;
    press('Escape'); timers(); act(() => screen.getByRole('button', { name: 'Below' }).focus());
    frame(now + 1000);
    expect(screen.getByRole('button', { name: 'Below' })).toHaveFocus();
    expect(scale(underlay) * 88).toBe(72);
  });
  it('refocuses the popup when show reverses a vertical exit before conceal finishes', () => {
    const unbounded = vi.spyOn(MaterialLibrary, 'unbounded');
    const { handle } = fixture({ selectedIndex: 1 }); settledOpen();
    press('ArrowRight');
    expect(radio('Gamma')).toHaveFocus();
    const material = unbounded.mock.results[3]!.value;
    const transition = vi.spyOn(material, 'setState');
    press('ArrowDown'); timers();
    expect(screen.getByRole('button', { name: 'Below' })).toHaveFocus();
    frame(now + 33);
    const menu = screen.getByRole('radiogroup');
    const aperture = menu.style.clipPath;
    const position = translation(slot(radio('Beta')));
    act(() => handle.current!.show());
    expect(radio('Gamma')).toHaveFocus();
    expect(menu.style.clipPath).toBe(aperture);
    expect(translation(slot(radio('Beta')))).toEqual(position);
    frame(now + 200);
    expect(radio('Gamma')).toHaveFocus();
    expect(menu.style.opacity).toBe('1');
    expect(material.getCurrentState()).toBe('focused');
    expect(transition).not.toHaveBeenCalled();
    press('ArrowLeft');
    expect(radio('Beta')).toHaveFocus();
    expect(material.getCurrentState()).toBe('default');
  });
  it('clears old trigger focus visuals before vertical handoff and a second popup', () => {
    const scope = createRef<HTMLDivElement>();
    render(<div ref={scope} data-rect="0,0,600,600"><FocusNavigationProvider containerRef={scope}>
      <div data-rect="100,100,88,88"><SingleSelectMenu options={OPTIONS.slice(0, 2)} /></div>
      <div data-rect="100,300,88,88"><SingleSelectMenu options={OPTIONS} selectedIndex={1} /></div>
    </FocusNavigationProvider></div>);
    const firstTrigger = screen.getByRole('button', { name: 'Alpha, selection menu' });
    const secondTrigger = screen.getByRole('button', { name: 'Beta, selection menu' });
    act(() => firstTrigger.focus()); press('Enter'); frame(1000);
    press('ArrowDown'); timers(); frame(now + 1000);
    expect(secondTrigger).toHaveFocus();
    expect(scale(firstTrigger)).toBeCloseTo(72 / 88, 6);
    press('Enter'); frame(now + 1000); press('ArrowRight'); frame(now + 1000);
    expect(radio('Gamma')).toHaveFocus();
    expect(scale(firstTrigger)).toBeCloseTo(72 / 88, 6);
    expect(firstTrigger).not.toHaveFocus();
    expect(firstTrigger).toHaveAttribute('aria-expanded', 'false');
  });
  it.each(['remove', 'hide'])('retires a %s floating root and returns popup-owned focus', operation => {
    const portal = document.createElement('div');
    portal.setAttribute('data-rect', '0,0,600,600'); document.body.appendChild(portal);
    const view = render(<Layout><FloatingPortalRootProvider root={portal}><SingleSelectMenu options={OPTIONS} /></FloatingPortalRootProvider></Layout>);
    settledOpen(); expect(radio('Alpha')).toHaveFocus();
    if (operation === 'remove') portal.remove(); else portal.style.display = 'none';
    frame(now + 33);
    expect(screen.queryByRole('radiogroup', { hidden: true })).toBeNull();
    expect(trigger()).toHaveFocus();
    expect(trigger().closest('[inert]')).toBeNull();
    view.unmount(); portal.remove();
  });
  it.each([
    ['bottom', 'ArrowUp', true, 67], ['bottom', 'ArrowUp', false, 67],
    ['bottom', 'ArrowDown', false, 67], ['top', 'ArrowDown', true, 67],
    ['top', 'ArrowDown', false, 67], ['top', 'ArrowUp', false, 67],
    ['bottom', 'ArrowUp', true, 100], ['bottom', 'ArrowUp', false, 200],
  ] as const)('excludes the App-scoped popup during a %s-clamped %s page exit (destination=%s, frame=%i)', (edge, key, hasDestination, time) => {
    vi.spyOn(FastScrollTracker, 'isCurrentlyFastScrolling', 'get').mockReturnValue(false);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      const popup = this.closest<HTMLElement>('[role="radiogroup"]');
      if (popup != null) {
        const x = Number.parseFloat(popup.style.left) || 0;
        const y = Number.parseFloat(popup.style.top) || 0;
        const root = this.closest<HTMLElement>('[role="radio"]');
        if (root != null) {
          const wrapper = slot(root);
          const physicalPosition = [...wrapper.parentElement!.children].indexOf(wrapper);
          const [shiftX, shiftY] = translation(wrapper);
          const combinedScale = composedOptionScale(root);
          const dimension = 88 * combinedScale;
          return new DOMRect(x + physicalPosition * 88 + shiftX + (88 - dimension) / 2, y + shiftY + (88 - dimension) / 2, dimension, dimension);
        }
        return new DOMRect(x, y, Number.parseFloat(popup.style.width), 88);
      }
      if (this.matches('[data-app-root], [data-app-content-root], [data-app-floating-portal-root]')) return new DOMRect(0, 0, 600, 600);
      const rect = this.closest('[data-rect]')?.getAttribute('data-rect')?.split(',').map(Number) ?? [0, 0, 600, 600];
      return new DOMRect(rect[0], rect[1], rect[2], rect[3]);
    });
    const onSelectionChange = vi.fn();
    render(<div data-rect="0,0,600,600"><App>
      {hasDestination && <button data-rect="100,300,88,88">Page destination</button>}
      <div data-rect={edge === 'bottom' ? '100,580,88,88' : '100,-40,88,88'}>
        <SingleSelectMenu options={OPTIONS} onSelectionChange={onSelectionChange} />
      </div>
    </App></div>);
    const originalTrigger = trigger();
    act(() => originalTrigger.focus()); press('Enter'); frame(now); frame(time);
    const popup = screen.getByRole('radiogroup');
    const pageScope = popup.closest('[data-app-content-root]');
    const portal = popup.closest('[data-app-floating-portal-root]');
    expect(pageScope).not.toBeNull(); expect(portal).not.toBeNull();
    expect(pageScope!.contains(originalTrigger)).toBe(true);
    expect(popup.style.top).toBe(edge === 'bottom' ? '512px' : '0px');
    const focused = radio('Alpha');
    const hiddenOption = radio('Beta');
    const slotRect = originalTrigger.closest('[data-rect]')!.getBoundingClientRect();
    const movingRect = focused.getBoundingClientRect();
    if ((edge === 'bottom' && key === 'ArrowUp') || (edge === 'top' && key === 'ArrowDown')) {
      expect(edge === 'bottom' ? movingRect.top < slotRect.top : movingRect.bottom > slotRect.bottom).toBe(true);
      if (time === 67) expect(Number(slot(hiddenOption).style.opacity)).toBe(0);
    }
    expect(focused).toHaveFocus();
    down(key); down(key, true);
    expect(focused).toHaveFocus(); expect(popup).toBeInTheDocument();
    up(key); timers();
    const expectedOwner = hasDestination ? screen.getByRole('button', { name: 'Page destination' }) : originalTrigger;
    if (hasDestination) expect(expectedOwner).toHaveFocus();
    frame(time + 150);
    expect(popup.isConnected).toBe(false);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(expectedOwner).toHaveFocus();
    expect(popup.contains(document.activeElement)).toBe(false);
    expect(originalTrigger).toHaveAttribute('aria-label', 'Alpha, selection menu');
    expect(onSelectionChange).not.toHaveBeenCalled();
  });
  it('removes the trigger from focus and accessibility while the popup owns it', () => {
    fixture(); settledOpen();
    expect(screen.queryByRole('button', { name: /selection menu/i })).toBeNull();
    const hiddenTrigger = document.querySelector<HTMLElement>('[aria-controls]')!;
    expect(hiddenTrigger).not.toHaveAttribute('tabindex');
    expect(hiddenTrigger.closest('[inert]')).not.toBeNull();
    expect(hiddenTrigger).toHaveAttribute('aria-expanded', 'true');
    expect(hiddenTrigger).not.toHaveAttribute('aria-haspopup');
    const id = screen.getByRole('radiogroup').id;
    expect(id).not.toBe('');
    expect(hiddenTrigger).toHaveAttribute('aria-controls', id);
    expect(radio('Alpha')).toHaveFocus();
    down('ArrowRight'); up('ArrowRight');
    expect(radio('Beta')).toHaveFocus();
    close();
    expect(trigger()).toHaveFocus();
    expect(trigger()).toHaveAttribute('tabindex', '0');
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(trigger()).not.toHaveAttribute('aria-controls');
    settledOpen();
    expect(screen.getByRole('radiogroup').id).toBe(id);
  });
  it.each([false, true])('uses physical Left/Right and logical Tab without wrapping (RTL=%s)', rtl => {
    fixture({ selectedIndex: 1 }, rtl); settledOpen();
    const menu = screen.getByRole('radiogroup');
    expect([...menu.querySelectorAll('[role="radio"]')].map(element => element.getAttribute('aria-label'))).toEqual(rtl ? ['Epsilon', 'Delta', 'Gamma', 'Beta', 'Alpha'] : ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon']);
    const row = slot(radio('Alpha')).parentElement!;
    expect(getComputedStyle(row).direction).toBe('ltr');
    press('ArrowRight'); expect(radio(rtl ? 'Alpha' : 'Gamma')).toHaveFocus();
    press('ArrowLeft'); expect(radio('Beta')).toHaveFocus();
    press('Tab'); expect(radio('Gamma')).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(radio('Beta')).toHaveFocus();
    press('Home'); press('End'); expect(radio('Beta')).toHaveFocus();
    for (let i = 0; i < OPTIONS.length - 1; i++) press('ArrowLeft');
    const first = radio(rtl ? 'Epsilon' : 'Alpha'); expect(first).toHaveFocus();
    const invalid = vi.fn(); first.addEventListener(INVALID_FOCUS_DIRECTION_EVENT, invalid);
    press('ArrowLeft'); expect(first).toHaveFocus(); expect(invalid).toHaveBeenCalledTimes(1);
    for (let i = 0; i < OPTIONS.length; i++) press('Tab');
    expect(radio('Epsilon')).toHaveFocus();
  });
  it('commits on key-up exactly once and refuses activation during close', () => {
    const changed = vi.fn(); fixture({ onSelectionChange: changed }); settledOpen();
    press('ArrowRight'); down('Enter'); down('Enter', true);
    expect(changed).not.toHaveBeenCalled();
    up('Enter');
    expect(changed.mock.calls).toEqual([[1]]);
    const group = screen.getByRole('radiogroup');
    expect(group).toHaveStyle({ pointerEvents: 'none' });
    fireEvent.pointerDown(radio('Delta'));
    expect(radio('Beta')).toHaveFocus();
    expect(fireEvent.keyDown(radio('Beta'), { key: 'Tab' })).toBe(false);
    expect(fireEvent.keyUp(radio('Beta'), { key: 'Enter' })).toBe(false);
    fireEvent.click(radio('Delta'));
    expect(changed.mock.calls).toEqual([[1]]);
    frame(now + 150);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveFocus();
    expect(trigger()).toHaveAttribute('aria-label', 'Beta, selection menu');
  });
  it('reselects without a callback and announces the selected choice', () => {
    const changed = vi.fn(); const { container } = fixture({ onSelectionChange: changed }); settledOpen();
    press('Enter'); frame(now + 150);
    expect(changed).not.toHaveBeenCalled();
    expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent('Alpha selected');
  });
  it('dims a disabled focused option, preserves focused/pressed material and never commits', () => {
    const changed = vi.fn(); fixture({ onSelectionChange: changed }); settledOpen();
    press('ArrowRight'); press('ArrowRight'); frame(now + 1000);
    const gamma = radio('Gamma');
    expect(gamma).toHaveFocus(); expect(gamma).toHaveAttribute('aria-disabled', 'true');
    expect(Number(gamma.style.opacity)).toBeCloseTo(0.5, 6);
    expect(composedOptionScale(gamma)).toBeCloseTo(POPUP_SCALE, 6);
    expect(indicator(radio('Alpha')).style.visibility).toBe('visible');
    down('Enter'); frame(now + 600);
    expect(composedOptionScale(gamma)).toBeCloseTo(POPUP_SCALE * 80 / 88, 6);
    expect(gamma.querySelector('[class*="backgroundLayers"]')).not.toHaveStyle({ display: 'none' });
    expect(indicator(radio('Alpha')).style.visibility).toBe('visible');
    up('Enter'); frame(now + 600);
    expect(composedOptionScale(gamma)).toBeCloseTo(POPUP_SCALE, 6);
    expect(changed).not.toHaveBeenCalled(); expect(screen.getByRole('radiogroup')).toBeInTheDocument();
    expect(radio('Alpha')).toHaveAttribute('aria-checked', 'true');
  });
  it('keeps icon and dot counter-scaling inside the material, except for pressed icon breathing', () => {
    fixture(); settledOpen();
    const alpha = radio('Alpha');
    const beta = radio('Beta');
    const icon = (element: HTMLElement) => element.querySelector<HTMLElement>('[class*="iconContent"]')!;
    const effectiveIconScale = (element: HTMLElement) => composedOptionScale(element) * scale(content(element)) * scale(icon(element));
    expect(effectiveIconScale(alpha)).toBeCloseTo(1, 6);
    expect(effectiveIconScale(beta)).toBeCloseTo(1, 6);
    expect(icon(alpha).style.transform).toContain('translateY(5px)');
    press('ArrowRight'); frame(now + 1000);
    down('Enter'); frame(now + 600);
    expect(effectiveIconScale(beta)).toBeCloseTo(80 / 88, 6);
    expect(scale(content(beta))).toBe(1 / POPUP_SCALE);
    expect(indicator(alpha).style.visibility).toBe('hidden');
    fireEvent.keyUp(window, { key: 'Enter' }); frame(now + 600);
    expect(effectiveIconScale(beta)).toBeCloseTo(1, 6);
    expect(indicator(alpha).style.visibility).toBe('visible');
  });
  it('suppresses the selected dot for the actual enabled pressed state and delayed release', () => {
    fixture(); settledOpen(); press('ArrowRight');
    down('Enter');
    expect(indicator(radio('Alpha')).style.visibility).toBe('hidden');
    // A global release ends the press without activating the option.
    fireEvent.keyUp(window, { key: 'Enter' });
    frame(now + 119);
    expect(indicator(radio('Alpha')).style.visibility).toBe('hidden');
    frame(now + 1);
    expect(indicator(radio('Alpha')).style.visibility).toBe('visible');
    expect(radio('Alpha')).toHaveAttribute('aria-checked', 'true');
  });
  it.each(['Escape', 'ArrowUp', 'ArrowDown'])('cancels %s only on release, ignoring down and repeats', key => {
    const changed = vi.fn(); fixture({ onSelectionChange: changed }); settledOpen();
    down(key); down(key, true); frame(now + 33);
    expect(screen.getByRole('radiogroup')).toBeInTheDocument(); expect(radio('Alpha')).toHaveFocus();
    up(key); timers();
    if (key !== 'Escape') expect(screen.getByRole('button', { name: key === 'ArrowUp' ? 'Above' : 'Below' })).toHaveFocus();
    frame(now + 150);
    expect(screen.queryByRole('radiogroup')).toBeNull(); expect(changed).not.toHaveBeenCalled();
    expect(trigger()).toHaveAttribute('aria-label', 'Alpha, selection menu');
  });
  it('ignores an already-cancelled key release', () => {
    fixture(); settledOpen();
    const event = new KeyboardEvent('keyup', { key: 'Escape', bubbles: true, cancelable: true });
    event.preventDefault(); fireEvent(radio('Alpha'), event); timers(); frame(now + 200);
    expect(radio('Alpha')).toHaveFocus(); expect(screen.getByRole('radiogroup')).toBeInTheDocument();
  });
  it('keeps a queued cancellation when focus moves within the same popup', () => {
    fixture(); settledOpen();
    up('Escape'); press('ArrowRight');
    expect(radio('Beta')).toHaveFocus();
    timers(); frame(now + 150);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveFocus();
    expect(trigger()).toHaveAttribute('aria-label', 'Alpha, selection menu');
  });
  it('activation wins over queued cancellation, then cannot commit again', () => {
    const changed = vi.fn(); fixture({ onSelectionChange: changed }); settledOpen();
    press('ArrowRight'); up('Escape'); press('Enter'); timers();
    fireEvent.click(radio('Delta')); frame(now + 150);
    expect(changed.mock.calls).toEqual([[1]]);
    expect(trigger()).toHaveAttribute('aria-label', 'Beta, selection menu');
  });
  it('cancellation begun before activation prevents committing hidden options', () => {
    const changed = vi.fn(); fixture({ onSelectionChange: changed }); settledOpen();
    press('Escape'); timers(); fireEvent.click(radio('Beta')); frame(now + 150);
    expect(changed).not.toHaveBeenCalled(); expect(trigger()).toHaveAttribute('aria-label', 'Alpha, selection menu');
  });
  it('does not steal focus from a newer owner during closing', () => {
    fixture(); settledOpen(); press('Escape'); timers();
    act(() => screen.getByRole('button', { name: 'Below' }).focus()); frame(now + 150);
    expect(screen.getByRole('button', { name: 'Below' })).toHaveFocus(); expect(screen.queryByRole('radiogroup')).toBeNull();
  });
  it('uses the slot origin and the same provider for a portalled vertical exit', () => {
    const portal = document.createElement('div'); portal.setAttribute('data-rect', '0,0,600,600'); document.body.append(portal);
    const view = render(<Layout><FloatingPortalRootProvider root={portal}><SingleSelectMenu options={OPTIONS} selectedIndex={4} /></FloatingPortalRootProvider></Layout>);
    settledOpen();
    expect(portal.contains(radio('Epsilon'))).toBe(true);
    press('ArrowDown'); timers(); expect(screen.getByRole('button', { name: 'Below' })).toHaveFocus();
    frame(now + 150); expect(screen.queryByRole('radiogroup')).toBeNull();
    view.unmount(); portal.remove();
  });
});

describe('SingleSelectMenu transient-history focus ownership', () => {
  it.each([[2, 67], [2, 245], [5, 67], [5, 245]])('reconciles a null blur and ancestor focus reset without closing %i options at %ims', async (count, time) => {
    const { changed } = appHostFixture(count!);
    open(); frame(time!); timers();
    const popup = screen.getByRole('radiogroup');
    const focused = radio(count === 2 ? 'Beta' : 'Epsilon');
    const materialNode = focused.querySelector('[class*="backgroundLayers"]');
    const nullBlur = vi.fn((event: Event) => expect((event as globalThis.FocusEvent).relatedTarget).toBeNull());
    focused.addEventListener('blur', nullBlur, { once: true });
    await act(async () => { focused.blur(); });
    expect(nullBlur).toHaveBeenCalledOnce();
    expect(screen.getByRole('radiogroup')).toBe(popup);
    expect(focused).toHaveFocus(); expect(focused.isConnected).toBe(true);
    expect(focused.closest('[inert], [aria-hidden="true"]')).toBeNull();
    const contentRoot = popup.closest<HTMLElement>('[data-app-content-root]')!;
    await act(async () => { contentRoot.focus(); });
    expect(focused).toHaveFocus();
    expect(screen.getByRole('radiogroup')).toBe(popup);
    expect(focused.querySelector('[class*="backgroundLayers"]')).toBe(materialNode);
    expect(focused).toHaveAttribute('aria-checked', 'true');
    expect(changed).not.toHaveBeenCalled();
    frame(now + 300);
    press('ArrowLeft'); press('Enter'); frame(now + 150);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(trigger()).toHaveFocus();
  });
  it.each(['Other owner', 'Plain owner'])('a new interactive %s supersedes a pending null-blur recovery', async name => {
    appHostFixture(5); open(); frame(245); timers();
    const focused = radio('Epsilon'); const popup = screen.getByRole('radiogroup');
    const owner = screen.getByRole('button', { name });
    await act(async () => { focused.blur(); owner.focus(); });
    expect(owner).toHaveFocus(); expect(popup.isConnected).toBe(false);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    frame(now + 1000); expect(owner).toHaveFocus();
  });
  it('does not recover an unrelated non-tabstop region as an application boundary', async () => {
    appHostFixture(2); open(); frame(245); timers();
    const focused = radio('Beta'); const owner = screen.getByTestId('foreign-structure');
    await act(async () => { focused.blur(); owner.focus(); });
    expect(owner).toHaveFocus(); expect(screen.queryByRole('radiogroup')).toBeNull();
    frame(now + 1000); expect(owner).toHaveFocus();
  });
  it.each([2, 5])('retains the returned trigger after %i-option cleanup history resets, without resurrecting the popup', async count => {
    appHostFixture(count); open(); frame(245); timers();
    press('Escape'); timers(); frame(now + 150); timers();
    const returned = trigger(); expect(returned).toHaveFocus();
    expect(window.history.back).toHaveBeenCalled();
    const state = { ...window.history.state }; delete state.__uitTransientBackEntry;
    window.history.replaceState(state, '', window.location.href);
    act(() => window.dispatchEvent(new PopStateEvent('popstate', { state })));
    frame(now + 200);
    await act(async () => { returned.blur(); });
    expect(returned).toHaveFocus(); expect(screen.queryByRole('radiogroup')).toBeNull();
    const foreign = screen.getByRole('button', { name: 'Other owner' });
    await act(async () => { returned.blur(); foreign.focus(); });
    expect(foreign).toHaveFocus(); expect(screen.queryByRole('radiogroup')).toBeNull();
  });
  it('retains a deliberate vertical destination through the later cleanup reset', async () => {
    appHostFixture(2); open(); frame(245); timers();
    press('ArrowDown'); timers(); frame(now + 150); timers();
    const destination = screen.getByRole('button', { name: 'Other owner' });
    expect(destination).toHaveFocus();
    frame(now + 200);
    await act(async () => { destination.blur(); });
    expect(destination).toHaveFocus(); expect(screen.queryByRole('radiogroup')).toBeNull();
  });
  it('does not retain a null blur after the existing history hold expires', async () => {
    appHostFixture(2); open(); frame(2000); timers();
    const focused = radio('Beta');
    await act(async () => { focused.blur(); });
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(focused.isConnected).toBe(false);
  });
  it('page teardown cancels the history hold before a subsequent null blur', async () => {
    appHostFixture(2); open(); frame(245); timers();
    const focused = radio('Beta');
    await act(async () => { window.dispatchEvent(new Event('pagehide')); focused.blur(); });
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(focused.isConnected).toBe(false);
  });
  it.each(['blur', 'pagehide'])('does not rearm recovery after %s, queued cleanup and delayed retired popstate', async lifecycle => {
    const view = appHostFixture(2); open(); frame(245); timers();
    const focused = radio('Beta');
    const retiredState = { ...window.history.state };
    try {
      await act(async () => {
        window.dispatchEvent(new Event(lifecycle));
        if (lifecycle === 'pagehide') focused.blur();
      });
      timers();
      expect(screen.queryByRole('radiogroup')).toBeNull();
      expect(window.history.back).toHaveBeenCalled(); // history cleanup is not suppressed
      frame(now + 200);
      act(() => window.dispatchEvent(new PopStateEvent('popstate', { state: retiredState })));
      timers();
      const destination = screen.getByRole('button', { name: 'Other owner' });
      act(() => destination.focus());
      expect(shouldRetainFocusedInteractableOnBlur(destination, null)).toBe(false);
      await act(async () => { destination.blur(); });
      expect(destination).not.toHaveFocus();
      expect(screen.queryByRole('radiogroup')).toBeNull();
    } finally {
      view.unmount();
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('focus'));
    }
  });
  it('pagehide prevents a live delayed Back event from rearming focus retention', async () => {
    const view = appHostFixture(2); open(); frame(245); timers();
    try {
      const state = { ...window.history.state }; delete state.__uitTransientBackEntry;
      window.history.replaceState(state, '', window.location.href);
      act(() => window.dispatchEvent(new Event('pagehide')));
      act(() => window.dispatchEvent(new PopStateEvent('popstate', { state })));
      frame(now + 150); timers();
      const returned = trigger();
      act(() => returned.focus());
      expect(shouldRetainFocusedInteractableOnBlur(returned, null)).toBe(false);
      await act(async () => { returned.blur(); });
      expect(returned).not.toHaveFocus();
      expect(screen.queryByRole('radiogroup')).toBeNull();
    } finally {
      view.unmount();
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('focus'));
    }
  });
  it.each(['blur', 'pagehide'])('resuming after %s allows new owner history, not stale queued cleanup', async lifecycle => {
    const view = appHostFixture(2); open(); frame(245); timers();
    const focused = radio('Beta');
    try {
      await act(async () => {
        window.dispatchEvent(new Event(lifecycle));
        if (lifecycle === 'pagehide') focused.blur();
      });
      // Resume before the already-scheduled old cleanup runs.
      act(() => window.dispatchEvent(new Event(lifecycle === 'pagehide' ? 'pageshow' : 'focus')));
      timers();
      const destination = screen.getByRole('button', { name: 'Other owner' });
      act(() => destination.focus());
      expect(shouldRetainFocusedInteractableOnBlur(destination, null)).toBe(false);
      await act(async () => { destination.blur(); });
      expect(destination).not.toHaveFocus();
      // A new explicit opening owns its own history mutation in the resumed lifecycle.
      open(); frame(now + 245); timers();
      const reopened = radio('Beta');
      await act(async () => { reopened.blur(); });
      expect(reopened).toHaveFocus();
      expect(screen.getByRole('radiogroup')).toBeInTheDocument();
    } finally {
      view.unmount();
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('focus'));
    }
  });
  it.each(['blur', 'pagehide'])('a fresh popup sharing a surviving entry after %s owns subsequent Back recovery', async lifecycle => {
    const declined = vi.fn(() => false);
    function SharedOwner() {
      useTransientBackNavigation(declined, null, { priority: 0, restoreFocus: false });
      return null;
    }
    const view = appHostFixture(2, <SharedOwner />); open(); frame(245); timers();
    const entry = window.history.state.__uitTransientBackEntry;
    try {
      await act(async () => {
        window.dispatchEvent(new Event(lifecycle));
        if (lifecycle === 'pagehide') radio('Beta').blur();
      });
      timers();
      expect(screen.queryByRole('radiogroup')).toBeNull();
      expect(window.history.state.__uitTransientBackEntry).toBe(entry);
      act(() => window.dispatchEvent(new Event(lifecycle === 'pagehide' ? 'pageshow' : 'focus')));
      open(); frame(now + 245); timers();
      expect(window.history.state.__uitTransientBackEntry).toBe(entry); // no redundant push
      const focused = radio('Beta');
      await act(async () => { focused.blur(); });
      expect(focused).toHaveFocus();
      const state = { ...window.history.state }; delete state.__uitTransientBackEntry;
      window.history.replaceState(state, '', window.location.href);
      act(() => window.dispatchEvent(new PopStateEvent('popstate', { state })));
      frame(now + 150); timers();
      const returned = trigger(); expect(returned).toHaveFocus();
      expect(declined).not.toHaveBeenCalled();
      frame(now + 200);
      await act(async () => { returned.blur(); });
      expect(returned).toHaveFocus(); expect(screen.queryByRole('radiogroup')).toBeNull();
    } finally {
      view.unmount();
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('focus'));
    }
  });
  it('fresh declined Back after resume rearms the shared entry with current focus ownership', async () => {
    const declined = vi.fn(() => false);
    function SharedOwner() {
      useTransientBackNavigation(declined, null, { priority: 0, restoreFocus: false });
      return null;
    }
    const view = appHostFixture(2, <SharedOwner />); open(); frame(245); timers();
    try {
      await act(async () => { window.dispatchEvent(new Event('blur')); });
      timers();
      const before = window.history.state.__uitTransientBackEntry;
      act(() => window.dispatchEvent(new Event('focus')));
      const returned = trigger(); act(() => returned.focus());
      press('Escape'); // new explicit Back input, not a delayed pre-teardown event
      expect(declined).toHaveBeenCalledOnce();
      const state = { ...window.history.state }; delete state.__uitTransientBackEntry;
      window.history.replaceState(state, '', window.location.href);
      act(() => window.dispatchEvent(new PopStateEvent('popstate', { state })));
      expect(declined).toHaveBeenCalledTimes(2);
      expect(window.history.state.__uitTransientBackEntry).not.toBe(before);
      expect(window.history.state.__uitTransientBackEntry).toEqual(expect.any(String));
      frame(now + 200);
      await act(async () => { returned.blur(); });
      expect(returned).toHaveFocus();
      expect(screen.queryByRole('radiogroup')).toBeNull();
    } finally {
      view.unmount();
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('focus'));
    }
  });
  it.each([true, false])('history-only Back after resume uses a live shared owner request (handled=%s)', async handled => {
    const handler = vi.fn(() => handled);
    function SharedOwner() {
      useTransientBackNavigation(handler, null, { priority: 0, restoreFocus: false });
      return null;
    }
    const view = appHostFixture(2, <SharedOwner />); open(); frame(245); timers();
    try {
      await act(async () => { window.dispatchEvent(new Event('blur')); });
      timers();
      const before = window.history.state.__uitTransientBackEntry;
      act(() => window.dispatchEvent(new Event('focus')));
      const returned = trigger(); act(() => returned.focus());
      const state = { ...window.history.state }; delete state.__uitTransientBackEntry;
      window.history.replaceState(state, '', window.location.href);
      // Native history traversal delivers popstate directly: no Escape/key pre-arm.
      act(() => window.dispatchEvent(new PopStateEvent('popstate', { state })));
      timers();
      expect(handler).toHaveBeenCalledOnce();
      expect(window.history.state.__uitTransientBackEntry).not.toBe(before);
      expect(window.history.state.__uitTransientBackEntry).toEqual(expect.any(String));
      frame(now + 200);
      await act(async () => { returned.blur(); });
      expect(returned).toHaveFocus();
      expect(screen.queryByRole('radiogroup')).toBeNull();
    } finally {
      view.unmount();
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('focus'));
    }
  });
  it('new popup registration during an old retired skip owns the eventual history entry', async () => {
    let setSharedEnabled: (value: boolean) => void = () => {};
    const handler = vi.fn(() => true);
    function SharedOwner() {
      const [enabled, setEnabled] = useState(true);
      setSharedEnabled = setEnabled;
      useTransientBackNavigation(enabled ? handler : undefined, null, { priority: 0, restoreFocus: false });
      return null;
    }
    const view = appHostFixture(2, <SharedOwner />);
    try {
      const retired = { ...window.history.state };
      act(() => setSharedEnabled(false)); timers();
      expect(window.history.back).toHaveBeenCalled();
      act(() => setSharedEnabled(true)); timers();
      const before = window.history.state.__uitTransientBackEntry;
      expect(before).not.toBe(retired.__uitTransientBackEntry);
      act(() => window.dispatchEvent(new Event('pagehide')));
      window.history.replaceState(retired, '', window.location.href);
      act(() => window.dispatchEvent(new PopStateEvent('popstate', { state: retired })));
      act(() => window.dispatchEvent(new Event('pageshow')));
      open();
      const popup = screen.getByRole('radiogroup');
      const state = { ...window.history.state }; delete state.__uitTransientBackEntry;
      window.history.replaceState(state, '', window.location.href);
      act(() => window.dispatchEvent(new PopStateEvent('popstate', { state })));
      timers(); frame(now + 245);
      expect(handler).not.toHaveBeenCalled();
      expect(screen.getByRole('radiogroup')).toBe(popup);
      expect(window.history.state.__uitTransientBackEntry).not.toBe(before);
      expect(window.history.state.__uitTransientBackEntry).toEqual(expect.any(String));
      const focused = radio('Beta');
      await act(async () => { focused.blur(); });
      expect(focused).toHaveFocus();
      expect(screen.getByRole('radiogroup')).toBe(popup);
    } finally {
      view.unmount();
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('focus'));
    }
  });
  it('fresh final-owner disable after resume owns cleanup without a new registration or Back key', async () => {
    let setSharedEnabled: (value: boolean) => void = () => {};
    const handler = vi.fn(() => true);
    function SharedOwner() {
      const [enabled, setEnabled] = useState(true);
      setSharedEnabled = setEnabled;
      const target = useRef<ButtonHandle>(null);
      useTransientBackNavigation(enabled ? handler : undefined, target.current?.getElement());
      return <Button ref={target} title="Shared return target" alwaysShowText />;
    }
    const view = appHostFixture(2, <SharedOwner />); open(); frame(245); timers();
    try {
      await act(async () => { window.dispatchEvent(new Event('blur')); });
      timers();
      act(() => window.dispatchEvent(new Event('focus')));
      const returned = screen.getByRole('button', { name: 'Shared return target' });
      act(() => returned.focus());
      const beforeCalls = vi.mocked(window.history.back).mock.calls.length;
      act(() => setSharedEnabled(false)); timers();
      expect(handler).not.toHaveBeenCalled();
      expect(window.history.back).toHaveBeenCalledTimes(beforeCalls + 1);
      expect(shouldRetainFocusedInteractableOnBlur(returned, null)).toBe(true);
      const state = { ...window.history.state }; delete state.__uitTransientBackEntry;
      window.history.replaceState(state, '', window.location.href);
      act(() => window.dispatchEvent(new PopStateEvent('popstate', { state })));
      frame(now + 200);
      await act(async () => { returned.blur(); });
      expect(returned).toHaveFocus();
      expect(screen.queryByRole('radiogroup')).toBeNull();
    } finally {
      view.unmount();
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('focus'));
    }
  });
  it.each([false, true])('conditional final-owner removal preserves its committed retirement activity (inactive=%s)', async inactive => {
    let removeShared: () => void = () => {};
    const handler = vi.fn(() => true);
    function SharedOwner() {
      useTransientBackNavigation(handler, null, { restoreFocus: false });
      return null;
    }
    function ResumeBeforePassiveCleanup() {
      useLayoutEffect(() => { if (inactive) window.dispatchEvent(new Event('focus')); }, []);
      return null;
    }
    function Control() {
      const [mounted, setMounted] = useState(true);
      removeShared = () => setMounted(false);
      return mounted ? <SharedOwner /> : <ResumeBeforePassiveCleanup />;
    }
    const view = appHostFixture(2, <Control />); open(); frame(245); timers();
    try {
      await act(async () => { window.dispatchEvent(new Event('blur')); });
      timers();
      if (!inactive) act(() => window.dispatchEvent(new Event('focus')));
      const returned = trigger(); act(() => returned.focus());
      const beforeCalls = vi.mocked(window.history.back).mock.calls.length;
      act(() => removeShared()); timers();
      expect(handler).not.toHaveBeenCalled();
      expect(window.history.back).toHaveBeenCalledTimes(beforeCalls + 1);
      expect(shouldRetainFocusedInteractableOnBlur(returned, null)).toBe(!inactive);
      await act(async () => { returned.blur(); });
      if (inactive) expect(returned).not.toHaveFocus();
      else expect(returned).toHaveFocus();
      expect(screen.queryByRole('radiogroup')).toBeNull();
    } finally {
      view.unmount();
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('focus'));
    }
  });
  it.each([true, false])('old cleanup dispatch preserves a new popup and ordinary Back still closes it (early listener=%s)', async earlyListener => {
    let setSharedEnabled: (value: boolean) => void = () => {};
    function SharedOwner() {
      const [enabled, setEnabled] = useState(true);
      setSharedEnabled = setEnabled;
      useTransientBackNavigation(enabled ? () => true : undefined, null, { restoreFocus: false });
      return null;
    }
    const view = appHostFixture(2, <SharedOwner />);
    let newlyRegistered: HTMLElement | null = null;
    const registerBeforeSharedHandler = () => {
      flushSync(() => view.handle.current!.show());
      newlyRegistered = screen.getByRole('radiogroup');
    };
    try {
      act(() => window.dispatchEvent(new Event('blur')));
      act(() => setSharedEnabled(false)); timers();
      expect(window.history.back).toHaveBeenCalled();
      act(() => window.dispatchEvent(new Event('focus')));
      const routeState = { ...window.history.state }; delete routeState.__uitTransientBackEntry;
      window.history.replaceState(routeState, '', window.location.href);
      window.addEventListener('popstate', registerBeforeSharedHandler, { capture: earlyListener, once: true });
      act(() => window.dispatchEvent(new PopStateEvent('popstate', { state: routeState })));
      timers(); frame(now + 245);
      expect(newlyRegistered).not.toBeNull();
      expect(screen.getByRole('radiogroup')).toBe(newlyRegistered);
      const focused = radio('Beta');
      await act(async () => { focused.blur(); });
      expect(focused).toHaveFocus();
      expect(screen.getByRole('radiogroup')).toBe(newlyRegistered);
      const backState = { ...window.history.state }; delete backState.__uitTransientBackEntry;
      window.history.replaceState(backState, '', window.location.href);
      act(() => window.dispatchEvent(new PopStateEvent('popstate', { state: backState })));
      frame(now + 150); timers();
      expect(screen.queryByRole('radiogroup')).toBeNull();
      expect(trigger()).toHaveFocus();
    } finally {
      window.removeEventListener('popstate', registerBeforeSharedHandler, earlyListener);
      view.unmount();
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('focus'));
    }
  });
  it('shared transient owners do not pop each other, and the final cleanup hold follows the returned owner', async () => {
    let setSiblingEnabled: (value: boolean) => void = () => {};
    const handler = vi.fn(() => true);
    function Sibling() {
      const [enabled, setEnabled] = useState(true);
      setSiblingEnabled = setEnabled;
      useTransientBackNavigation(enabled ? handler : undefined, null, { priority: 0, restoreFocus: false });
      return null;
    }
    const view = appHostFixture(2, <Sibling />); open(); frame(245); timers();
    const popup = screen.getByRole('radiogroup'); const focused = radio('Beta');
    await act(async () => { focused.blur(); });
    expect(focused).toHaveFocus(); expect(screen.getByRole('radiogroup')).toBe(popup);
    act(() => view.handle.current!.dismiss()); frame(now + 150); timers();
    const returned = trigger(); expect(returned).toHaveFocus();
    expect(window.history.back).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
    act(() => setSiblingEnabled(false)); timers();
    expect(window.history.back).toHaveBeenCalledOnce();
    frame(now + 200);
    await act(async () => { returned.blur(); });
    expect(returned).toHaveFocus(); expect(screen.queryByRole('radiogroup')).toBeNull();
  });
  it('explicit history Back keeps cancellation, return focus and delayed reset ownership', async () => {
    appHostFixture(5); open(); frame(245); timers();
    const state = { ...window.history.state }; delete state.__uitTransientBackEntry;
    window.history.replaceState(state, '', window.location.href);
    act(() => window.dispatchEvent(new PopStateEvent('popstate', { state })));
    frame(now + 150); timers();
    const returned = trigger(); expect(returned).toHaveFocus();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    frame(now + 200);
    await act(async () => { returned.blur(); });
    expect(returned).toHaveFocus();
    expect(returned).toHaveAttribute('aria-label', 'Epsilon, selection menu');
  });
  it.each(['dismiss', 'replace', 'hide', 'detach', 'window', 'unmount'])('does not revive a popup after %s supersedes a queued reset', async action => {
    const view = appHostFixture(2); open(); frame(245); timers();
    const focused = radio('Beta'); const popup = screen.getByRole('radiogroup');
    const floatingRoot = popup.parentElement!;
    const floatingParent = floatingRoot.parentElement!;
    const foreign = screen.getByRole('button', { name: 'Other owner' });
    await act(async () => {
      focused.blur();
      if (action === 'dismiss') view.handle.current!.dismiss();
      if (action === 'replace') view.rerender(view.tree(view.options.map(option => ({ ...option, label: `${option.label} updated` }))));
      if (action === 'hide') popup.style.display = 'none';
      if (action === 'detach') floatingRoot.remove();
      if (action === 'window') window.dispatchEvent(new Event('blur'));
      if (action === 'unmount') view.unmount();
      if (action !== 'unmount') foreign.focus();
    });
    frame(now + 1000);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    if (action !== 'unmount') expect(foreign).toHaveFocus();
    else expect(focused.isConnected).toBe(false);
    if (action === 'detach') floatingParent.appendChild(floatingRoot);
  });
});

describe('SingleSelectMenu callback lifecycle', () => {
  it('does not close a menu reopened by the selection callback', () => {
    const handle = createRef<SingleSelectMenuHandle>(); const changed = vi.fn(() => handle.current!.show());
    render(<Layout><SingleSelectMenu ref={handle} options={OPTIONS} onSelectionChange={changed} /></Layout>);
    settledOpen(); press('ArrowRight'); press('Enter'); frame(now + 1000);
    expect(changed.mock.calls).toEqual([[1]]); expect(screen.getByRole('radiogroup')).toBeInTheDocument();
    expect(radio('Beta')).toHaveAttribute('aria-checked', 'true');
  });
  it('retires the old popup when a callback throws', () => {
    const error = new Error('selection callback failed');
    const errors: unknown[] = []; const handleError = (event: ErrorEvent) => { errors.push(event.error); event.preventDefault(); };
    window.addEventListener('error', handleError);
    fixture({ onSelectionChange: () => { throw error; } }); settledOpen(); press('ArrowRight'); press('Enter'); frame(now + 150);
    expect(errors).toContain(error); expect(screen.queryByRole('radiogroup')).toBeNull(); expect(trigger()).toHaveFocus();
    window.removeEventListener('error', handleError);
  });
  it('does not dismiss callback replacement or run an old queued cancellation', () => {
    const handle = createRef<SingleSelectMenuHandle>();
    const replacement = OPTIONS.slice(0, 2);
    const view = render(<Layout><SingleSelectMenu ref={handle} options={OPTIONS} onSelectionChange={() => {
      flushSync(() => view.rerender(<Layout><SingleSelectMenu ref={handle} options={replacement} selectedIndex={1} /></Layout>));
      handle.current!.show();
    }} /></Layout>);
    settledOpen(); press('ArrowRight'); up('Escape'); press('Enter'); timers(); frame(now + 1000);
    expect(screen.getAllByRole('radio')).toHaveLength(2); expect(radio('Beta')).toHaveFocus(); expect(radio('Beta')).toHaveAttribute('aria-checked', 'true');
  });
  it('dismisses immediately on request, including before the first reveal frame', () => {
    const { handle } = fixture();
    open(false);
    act(() => handle.current!.dismiss(false));
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveFocus();
    frame(33);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    settledOpen();
    act(() => handle.current!.dismiss(false));
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveFocus();
  });
  it('lets an outside pointer through without retiring the closing popup early', () => {
    const changed = vi.fn(); fixture({ onSelectionChange: changed }); settledOpen();
    press('Escape'); timers();
    const popup = screen.getByRole('radiogroup');
    const below = screen.getByRole('button', { name: 'Below' });
    const onClick = vi.fn(); below.addEventListener('click', onClick);
    fireEvent.pointerDown(below);
    act(() => below.focus());
    fireEvent.click(below);
    expect(onClick).toHaveBeenCalledOnce();
    expect(popup).toBeInTheDocument();
    frame(now + 150);
    expect(popup).not.toBeInTheDocument();
    expect(below).toHaveFocus();
    expect(changed).not.toHaveBeenCalled();
  });
  it('returns to the trigger if the vertical destination refuses focus', () => {
    fixture(); settledOpen();
    const below = screen.getByRole('button', { name: 'Below' });
    const focus = vi.spyOn(below, 'focus').mockImplementation(() => {});
    press('ArrowDown'); timers();
    expect(focus).toHaveBeenCalledOnce();
    expect(radio('Alpha')).toHaveFocus();
    frame(now + 150);
    expect(trigger()).toHaveFocus();
  });
  it('does not restart an already closing animation on repeated dismiss', () => {
    const { handle } = fixture(); settledOpen();
    act(() => handle.current!.dismiss()); frame(now + 33); act(() => handle.current!.dismiss()); frame(now + 117);
    expect(screen.queryByRole('radiogroup')).toBeNull(); expect(trigger()).toHaveFocus();
  });
});

describe('SingleSelectMenu reveal frames', () => {
  const samples = [
    [33, 0, 0, 1], [66, 0.768101201, 0, 1], [100, 1, 0.302147533, 0.945064085],
    [133, 1, 0.618872604, 0.887477708], [166, 1, 0.823001617, 0.850363342],
    [200, 1, 0.944764809, 0.828224580], [233, 1, 1, POPUP_SCALE],
  ] as const;
  it.each([false, true])('samples the first transparent frame, reveal, and focus animation at 30fps (RTL=%s)', rtl => {
    vi.spyOn(FastScrollTracker, 'isCurrentlyFastScrolling', 'get').mockReturnValue(false);
    const unbounded = vi.spyOn(MaterialLibrary, 'unbounded');
    fixture({ selectedIndex: 1 }, rtl); open(false);
    const menu = screen.getByRole('radiogroup');
    const selected = radio('Beta');
    const rest = radio('Delta');
    const selectedPhysical = rtl ? 3 : 1;
    const selectedMaterial = unbounded.mock.results[selectedPhysical + 1]!.value;
    const restMaterial = unbounded.mock.results[(rtl ? 1 : 3) + 1]!.value;
    expect(selected).toHaveFocus();
    expect(menu.style.opacity).toBe('0');
    expect(scale(selected)).toBe(POPUP_SCALE);
    expect(selectedMaterial.getCurrentState()).toBe('focused');
    const anchorLeft = rtl ? 352 : 0;
    for (const [time, alpha, geometry, selectedScale] of samples) {
      frame(time);
      expect(Number(menu.style.opacity)).toBeCloseTo(alpha, 6);
      expect(restMaterial.getCurrentState()).toBe('default');
      expect(scale(rest)).toBe(POPUP_SCALE);
      expect(scale(slot(selected))).toBeCloseTo(selectedScale, 6);
      if (time === 33) expect(scale(selected)).toBeGreaterThan(POPUP_SCALE);
      if (time === 100 || time === 233) expect(scale(selected)).toBeLessThan(1);
      expect(scale(content(selected))).toBeCloseTo(1 / selectedScale, 6);
      expect(translation(slot(selected))[0]).toBeCloseTo((anchorLeft - selectedPhysical * 88) * (1 - geometry), 5);
      expect(translation(slot(selected))[1]).toBe(0);
      expect(menu.style.clipPath).toBe(`inset(0px ${Math.round((440 - anchorLeft - 88) * (1 - geometry))}px 0px ${Math.round(anchorLeft * (1 - geometry))}px round var(--uit-corner-radius-large))`);
      const intendedOptionAlpha = Math.max(0, Math.min(1, (geometry - 0.5) / 0.5));
      expect(Number(slot(rest).style.opacity)).toBeCloseTo(intendedOptionAlpha, 7);
    }
    frame(300);
    expect(scale(selected)).toBe(1);
    expect(composedOptionScale(selected) * 88).toBe(72);
  });
  it('skips both reveal and conceal with reduced motion', () => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const { handle } = fixture(); open(false);
    expect(screen.getByRole('radiogroup').style.opacity).toBe('1');
    expect(composedOptionScale(radio('Alpha')) * 88).toBe(72);
    expect(radio('Alpha')).toHaveFocus();
    act(() => handle.current!.dismiss());
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveFocus();
  });
  it('preserves exact alpha endpoints and the reveal curve', () => {
    const samples = [[-1, 0], [0, 0], [0.4, 0], [0.5, 0], [0.5001, 0.0002], [0.6, 0.2], [0.75, 0.5], [1, 1], [2, 1]];
    for (const [geometry, expected] of samples) {
      const revealed = optionRevealOpacity(false, geometry!);
      if (expected === 0 || expected === 1) expect(revealed).toBe(expected);
      else expect(revealed).toBeCloseTo(expected!, 12);
      expect(optionRevealOpacity(true, geometry!)).toBe(1);
    }
  });
  it('keeps unrevealed roots at exact zero while preserving material identity, geometry and closing ownership', () => {
    const { handle } = fixture({ selectedIndex: 0 }); open();
    const menu = screen.getByRole('radiogroup');
    const gamma = radio('Gamma');
    const materialNode = gamma.querySelector('[class*="backgroundLayers"]');
    const opacity = (element: HTMLElement) => Number(element.style.opacity);
    for (const time of [0, 33, 67]) {
      frame(time);
      expect(opacity(slot(radio('Alpha')))).toBe(1);
      for (const label of ['Beta', 'Gamma', 'Delta', 'Epsilon']) {
        const root = radio(label);
        expect(opacity(slot(root))).toBe(0);
        expect(opacity(menu) * opacity(slot(root))).toBe(0);
      }
      if (time === 0) expect(opacity(menu)).toBe(0);
      expect(gamma.querySelector('[class*="backgroundLayers"]')).toBe(materialNode);
      expect(composedOptionScale(gamma) * 88).toBeCloseTo(72 * 72 / 88, 6);
    }
    frame(100);
    expect(opacity(slot(radio('Beta')))).toBeCloseTo((0.618872604 - 0.5) / 0.5, 7);
    frame(200);
    expect(opacity(menu)).toBe(1);
    expect(opacity(slot(radio('Beta')))).toBe(1);
    act(() => handle.current!.dismiss()); frame(300);
    expect(opacity(menu)).toBeGreaterThan(0);
    expect(opacity(slot(radio('Beta')))).toBe(0);
    expect(opacity(menu) * opacity(slot(radio('Beta')))).toBe(0);
    frame(350);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(materialNode!.isConnected).toBe(false);
    expect(trigger()).toHaveFocus();
  });
  it('preserves the four-pixel boundary nudge outside the composed reveal scale', () => {
    fixture(); settledOpen();
    for (let i = 1; i < OPTIONS.length; i++) press('ArrowRight');
    const target = radio('Epsilon');
    const wrapper = slot(target);
    press('ArrowRight'); frame(now + 150);
    expect(scale(wrapper)).toBe(POPUP_SCALE);
    expect(target.style.getPropertyValue('--uit-container-translation-x')).toBe('4px');
    expect(target.style.getPropertyValue('--uit-container-translation-y')).toBe('0px');
    expect(wrapper.style.getPropertyValue('--uit-menu-reveal-scale')).toBe(String(POPUP_SCALE));
    expect(target.style.translate).toBe('calc(var(--uit-container-translation-x) / var(--uit-menu-reveal-scale)) calc(var(--uit-container-translation-y) / var(--uit-menu-reveal-scale))');
    const localTranslation = Number.parseFloat(target.style.getPropertyValue('--uit-container-translation-x')) / Number(wrapper.style.getPropertyValue('--uit-menu-reveal-scale'));
    expect(scale(wrapper) * localTranslation).toBe(4);
    frame(now + 150);
    expect(target.style.getPropertyValue('--uit-container-translation-x')).toBe('0px');
    expect(target).toHaveFocus();
  });
  it('keeps the stock focus transition while reveal geometry changes', () => {
    vi.spyOn(FastScrollTracker, 'isCurrentlyFastScrolling', 'get').mockReturnValue(false);
    const material = MaterialLibrary.unbounded();
    const transition = vi.spyOn(material, 'setState');
    vi.spyOn(MaterialLibrary, 'unbounded').mockReturnValueOnce(MaterialLibrary.unbounded()).mockReturnValueOnce(material);
    fixture(); open(false);
    const focused = radio('Alpha');
    const materialElement = focused.querySelector('[class*="backgroundLayers"]');
    expect(transition).toHaveBeenCalledWith('default', 'focused', true);
    for (const time of [33, 67, 100, 133, 167, 200, 233, 300]) {
      frame(time);
      expect(focused.querySelector('[class*="backgroundLayers"]')).toBe(materialElement);
    }
    const changes = transition.mock.calls.filter(([previous, next]) => previous !== next);
    expect(changes).toEqual([['default', 'focused', true]]);
    expect(composedOptionScale(focused) * 88).toBe(72);
    expect(composedOptionScale(focused) * scale(content(focused)) * scale(focused.querySelector<HTMLElement>('[class*="iconContent"]')!)).toBeCloseTo(1, 8);
  });
  it('keeps reveal position and outgoing/incoming scale continuous through a mid-motion selection and reversal', () => {
    const handle = createRef<SingleSelectMenuHandle>();
    const view = render(<Layout><SingleSelectMenu ref={handle} options={OPTIONS} selectedIndex={0} /></Layout>);
    open(); frame(100);
    const outgoing = 1 / scale(content(radio('Alpha')));
    const before = translation(slot(radio('Alpha')));
    view.rerender(<Layout><SingleSelectMenu ref={handle} options={OPTIONS} selectedIndex={1} /></Layout>);
    expect(1 / scale(content(radio('Alpha')))).toBeCloseTo(outgoing, 9);
    expect(1 / scale(content(radio('Beta')))).toBeCloseTo(POPUP_SCALE, 9);
    expect(translation(slot(radio('Alpha')))).toEqual(before);
    act(() => handle.current!.dismiss());
    frame(120);
    const incoming = 1 / scale(content(radio('Beta')));
    expect(incoming).toBeGreaterThan(POPUP_SCALE);
    expect(incoming).toBeLessThan(1);
    const beforeReverse = translation(slot(radio('Beta')));
    act(() => handle.current!.show());
    expect(translation(slot(radio('Beta')))).toEqual(beforeReverse);
    expect(1 / scale(content(radio('Beta')))).toBe(incoming);
    frame(333);
    expect(1 / scale(content(radio('Alpha')))).toBe(POPUP_SCALE);
    expect(1 / scale(content(radio('Beta')))).toBe(POPUP_SCALE);
  });
  it('decays a changed selection to the collapsed endpoint before the fade ends', () => {
    const handle = createRef<SingleSelectMenuHandle>();
    const view = render(<Layout><SingleSelectMenu ref={handle} options={OPTIONS} selectedIndex={0} /></Layout>);
    open(); frame(100);
    view.rerender(<Layout><SingleSelectMenu ref={handle} options={OPTIONS} selectedIndex={1} /></Layout>);
    act(() => handle.current!.dismiss()); frame(133);
    expect(1 / scale(content(radio('Alpha')))).toBe(POPUP_SCALE);
    expect(1 / scale(content(radio('Beta')))).toBe(1);
    expect(translation(slot(radio('Beta')))).toEqual([-88, 0]);
    expect(Number(screen.getByRole('radiogroup').style.opacity)).toBeLessThan(1);
    frame(250); expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveAttribute('aria-label', 'Beta, selection menu');
  });
  it('does not restart an opening animation when show is repeated', () => {
    const { handle } = fixture(); open(false);
    act(() => { expect(handle.current!.show()).toBe(true); });
    frame(33); frame(100); act(() => { expect(handle.current!.show()).toBe(true); }); frame(233);
    expect(screen.getByRole('radiogroup').style.clipPath).toBe('inset(0px 0px 0px 0px round var(--uit-corner-radius-large))');
    expect(1 / scale(content(radio('Alpha')))).toBe(POPUP_SCALE);
  });
});

describe('Container opacity ownership', () => {
  it.each(['reduced', 'entry'])('preserves caller opacity across %s snaps, focus and disabled transitions', mode => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation(() => ({ matches: mode === 'reduced', addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const style = { opacity: 0.3 };
    const tree = (disabled: boolean) => <div data-page-transition-phase={mode === 'entry' ? 'entering' : undefined}><Container aria-label="Composed opacity" width={88} height={88} disabled={disabled} customAlpha={0.4} style={style} /></div>;
    const view = render(tree(false));
    const target = screen.getByRole('button', { name: 'Composed opacity' });
    expect(target.style.opacity).toBe('0.3');
    act(() => target.focus()); expect(target.style.opacity).toBe('0.3');
    view.rerender(tree(true)); expect(target.style.opacity).toBe('0.3');
    view.rerender(tree(false)); expect(target.style.opacity).toBe('0.3');
    act(() => target.blur()); expect(target.style.opacity).toBe('0.3');
  });
  it('multiplies state opacity by customAlpha when caller style does not own opacity', () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const tree = (disabled: boolean) => <Container aria-label="Multiplied opacity" width={88} height={88} disabled={disabled} customAlpha={0.4} />;
    const view = render(tree(false));
    const target = screen.getByRole('button', { name: 'Multiplied opacity' });
    act(() => target.focus()); expect(target.style.opacity).toBe('0.4');
    view.rerender(tree(true)); expect(target.style.opacity).toBe('0.2');
    view.rerender(tree(false)); expect(target.style.opacity).toBe('0.4');
  });
  it('animates visible focus and press beneath an ancestor with hidden visibility', () => {
    vi.spyOn(FastScrollTracker, 'isCurrentlyFastScrolling', 'get').mockReturnValue(false);
    const material = MaterialLibrary.button();
    const stateChange = vi.spyOn(material, 'setState');
    const animations = vi.fn((_context: { animated: boolean }) => []);
    const tree = (state: 'default' | 'focused' | 'pressed') => <div style={{ visibility: 'hidden' }}><Container aria-label="Visible descendant" width={88} height={88} style={{ visibility: 'visible' }} material={material} interactionStateOverride={{ state, isDisabled: false }} stateChangeAnimations={animations} /></div>;
    const view = render(tree('default'));
    const target = screen.getByRole('button', { name: 'Visible descendant' });
    view.rerender(tree('focused'));
    expect(animations.mock.calls.at(-1)?.[0]).toMatchObject({ animated: true });
    expect(stateChange).toHaveBeenLastCalledWith('default', 'focused', true);
    expect(scale(target)).toBe(72 / 88);
    frame(1000); expect(scale(target)).toBe(1);
    view.rerender(tree('pressed'));
    expect(animations.mock.calls.at(-1)?.[0]).toMatchObject({ animated: true });
    expect(stateChange).toHaveBeenLastCalledWith('focused', 'pressed', true);
    expect(scale(target)).toBe(1);
    frame(now + 1000); expect(scale(target)).toBeCloseTo(72 / 88, 6);
  });
  it('animates visible content when the container root has hidden visibility', () => {
    vi.spyOn(FastScrollTracker, 'isCurrentlyFastScrolling', 'get').mockReturnValue(false);
    const material = MaterialLibrary.button();
    const stateChange = vi.spyOn(material, 'setState');
    const animations = vi.fn((_context: { animated: boolean }) => []);
    const tree = (state: 'default' | 'focused' | 'pressed') => <Container aria-label="Hidden root" width={88} height={88} style={{ visibility: 'hidden' }} contentStyle={{ visibility: 'visible' }} material={material} interactionStateOverride={{ state, isDisabled: false }} stateChangeAnimations={animations}>Visible content</Container>;
    const view = render(tree('default'));
    const target = view.container.querySelector<HTMLElement>('[aria-label="Hidden root"]')!;
    const visibleContent = view.container.querySelector<HTMLElement>('[data-uit-content-surface]')!;
    expect(visibleContent.style.visibility).toBe('visible');
    view.rerender(tree('focused'));
    expect(animations.mock.calls.at(-1)?.[0]).toMatchObject({ animated: true });
    expect(stateChange).toHaveBeenLastCalledWith('default', 'focused', true);
    expect(scale(target)).toBe(72 / 88);
    frame(1000); expect(scale(target)).toBe(1);
    view.rerender(tree('pressed'));
    expect(animations.mock.calls.at(-1)?.[0]).toMatchObject({ animated: true });
    expect(stateChange).toHaveBeenLastCalledWith('focused', 'pressed', true);
    expect(scale(target)).toBe(1);
    frame(now + 1000); expect(scale(target)).toBeCloseTo(72 / 88, 6);
    expect(visibleContent.style.visibility).toBe('visible');
  });
  it('places noninteractive hidden state changes at their target before an opacity reveal', () => {
    const animations = vi.fn((_context: { animated: boolean }) => []);
    const tree = (opacity: number, state: 'default' | 'focused') => <div inert={opacity === 0} style={{ opacity }}><Container aria-label="Hidden state" width={88} height={88} interactionStateOverride={{ state, isDisabled: false }} stateChangeAnimations={animations} /></div>;
    const view = render(tree(0, 'default'));
    view.rerender(tree(0, 'focused'));
    const target = screen.getByRole('button', { name: 'Hidden state' });
    expect(animations.mock.calls.at(-1)?.[0]).toMatchObject({ animated: false });
    expect(scale(target)).toBe(1);
    view.rerender(tree(1, 'focused'));
    expect(scale(target)).toBe(1);
  });
  it.each([['focused', 1], ['pressed', 80 / 88]] as const)('seeds an initial %s override before DOM focus and preserves ordinary input after release', (state, initialScale) => {
    const tree = (controlled: boolean) => <Button aria-label="Initial interaction" icon={TEST_ICON} width={88} interactionStateOverride={controlled ? { state, isDisabled: false } : undefined} />;
    const view = render(tree(true));
    const target = screen.getByRole('button', { name: 'Initial interaction' });
    expect(scale(target)).toBe(initialScale);
    act(() => target.focus()); view.rerender(tree(false)); frame(1000);
    expect(target).toHaveFocus(); expect(scale(target)).toBe(1);
    down('Enter'); frame(now + 600);
    expect(scale(target)).toBeCloseTo(80 / 88, 6);
    up('Enter'); frame(now + 600);
    expect(scale(target)).toBe(1);
  });
  it('clears material focus when a focused Button becomes nonfocusable before DOM blur', () => {
    const tree = (focusable: boolean) => <Button aria-label="Focus owner" icon={TEST_ICON} width={88} focusable={focusable} />;
    const view = render(tree(true));
    const target = screen.getByRole('button', { name: 'Focus owner' });
    act(() => target.focus()); frame(1000);
    expect(scale(target)).toBe(1);
    view.rerender(tree(false)); frame(now + 1000);
    expect(scale(target)).toBeCloseTo(72 / 88, 6);
    view.rerender(tree(true));
    act(() => screen.getByRole('button', { name: 'Focus owner' }).blur()); frame(now + 1000);
    expect(scale(target)).toBeCloseTo(72 / 88, 6);
  });
});

describe('SingleSelectMenu placement and disposal', () => {
  it.each(['100,580,88,88', '580,200,88,88'])('anchors the fixed slot and clamps both axes at %s', rect => {
    fixture(); screen.getByTestId('anchor').setAttribute('data-rect', rect); settledOpen();
    const menu = screen.getByRole('radiogroup');
    expect(Number.parseFloat(menu.style.left)).toBeLessThanOrEqual(160);
    expect(Number.parseFloat(menu.style.top)).toBeLessThanOrEqual(512);
    expect(Number.parseFloat(menu.style.left)).toBeGreaterThanOrEqual(0);
    expect(Number.parseFloat(menu.style.top)).toBeGreaterThanOrEqual(0);
  });
  it('uses the root slot, not the scaled trigger bounds', () => {
    const { handle } = fixture();
    const button = trigger(); Object.defineProperty(button, 'getBoundingClientRect', { value: () => new DOMRect(108, 208, 72, 72), configurable: true });
    act(() => handle.current!.show()); frame(1000);
    expect(screen.getByRole('radiogroup').style.left).toBe('100px');
    expect(screen.getByRole('radiogroup').style.top).toBe('200px');
  });
  it.each([SingleSelectMenuExpansionDirection.AUTO, SingleSelectMenuExpansionDirection.START_TO_END, SingleSelectMenuExpansionDirection.END_TO_START])('fits or clamps the explicit %s alignment', expansionDirection => {
    fixture({ expansionDirection }); screen.getByTestId('anchor').setAttribute('data-rect', '500,200,88,88'); settledOpen();
    expect(screen.getByRole('radiogroup').style.left).toBe(expansionDirection === SingleSelectMenuExpansionDirection.START_TO_END ? '160px' : '148px');
  });
  it('clamps inside safe-area insets in both axes', () => {
    const { handle } = fixture({ expansionDirection: SingleSelectMenuExpansionDirection.END_TO_START });
    screen.getByTestId('anchor').setAttribute('data-rect', '0,0,88,88');
    const probe = handle.current!.getElement()!.querySelector<HTMLElement>('[class*="insetProbe"]')!;
    probe.style.padding = '16px 20px 24px 28px';
    act(() => handle.current!.show()); frame(1000);
    expect(screen.getByRole('radiogroup').style.left).toBe('28px');
    expect(screen.getByRole('radiogroup').style.top).toBe('16px');
  });
  it('refuses a popup too large for the usable viewport', () => {
    const { handle } = fixture();
    vi.stubGlobal('visualViewport', { offsetLeft: 10, offsetTop: 20, width: 300, height: 60 });
    expect(handle.current!.show()).toBe(false);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
  });
  it.each(['move', 'hide', 'detach', 'rtl', 'viewport'])('dismisses on %s and clears frame work after unmount', change => {
    const view = fixture(); settledOpen(); const anchor = screen.getByTestId('anchor');
    if (change === 'move') anchor.setAttribute('data-rect', '101,200,88,88');
    if (change === 'hide') anchor.style.display = 'none';
    if (change === 'detach') anchor.remove();
    if (change === 'rtl') anchor.setAttribute('dir', 'rtl');
    if (change === 'viewport') vi.stubGlobal('visualViewport', { offsetLeft: 0, offsetTop: 0, width: 599, height: 600 });
    frame(now + 33); expect(screen.queryByRole('radiogroup')).toBeNull();
    if (change === 'move' || change === 'rtl' || change === 'viewport') expect(trigger()).toHaveFocus();
    if (change === 'detach') view.container.firstChild!.appendChild(anchor);
    view.unmount(); expect(frames.size).toBe(0);
  });
  it.each(['hidden', 'detached', 'disabled'] as const)('returns false when the trigger is %s', reason => {
    const { handle } = fixture({ disabled: reason === 'disabled' });
    const anchor = screen.getByTestId('anchor');
    const parent = anchor.parentElement!;
    if (reason === 'hidden') anchor.style.display = 'none';
    if (reason === 'detached') anchor.remove();
    try {
      expect(handle.current!.show()).toBe(false);
      expect(screen.queryByRole('radiogroup', { hidden: true })).toBeNull();
    } finally {
      if (reason === 'detached') parent.insertBefore(anchor, screen.getByRole('button', { name: 'Below' }));
    }
  });
  it('preserves focus and placement on an equivalent rerender, repeated show and close reversal', () => {
    const { handle, rerender } = fixture(); settledOpen();
    press('ArrowRight');
    const focused = radio('Beta');
    const popup = screen.getByRole('radiogroup');
    const { left, top } = popup.style;
    rerender(<Layout><SingleSelectMenu ref={handle} options={OPTIONS.map(option => ({ disabled: false, ...option }))} showSelectionDot={false} /></Layout>);
    act(() => { expect(handle.current!.show()).toBe(true); });
    expect(focused).toHaveFocus();
    expect(indicator(radio('Alpha')).style.visibility).toBe('hidden');
    act(() => handle.current!.dismiss()); frame(now + 33);
    const clip = popup.style.clipPath;
    act(() => { expect(handle.current!.show()).toBe(true); });
    expect(screen.getByRole('radiogroup')).toBe(popup);
    expect(popup.style.left).toBe(left);
    expect(popup.style.top).toBe(top);
    expect(popup.style.clipPath).toBe(clip);
    expect(popup).not.toHaveStyle({ pointerEvents: 'none' });
    expect(focused).toHaveFocus();
  });
  it.each([
    { icon: 'other.svg' }, { label: 'Updated option' }, { disabled: true },
    { applyIconTinting: false }, { presentation: SingleSelectMenuPresentation.CLEAR },
  ])('dismisses when an option changes: %o', change => {
    const { rerender } = fixture(); settledOpen();
    const options = [{ ...OPTIONS[0]!, ...change }, ...OPTIONS.slice(1)];
    rerender(<Layout><SingleSelectMenu options={options} /></Layout>);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveFocus();
  });
  it.each([
    { disabled: true }, { expansionDirection: SingleSelectMenuExpansionDirection.END_TO_START },
  ])('dismisses immediately on configuration change: %o', change => {
    const { handle, rerender } = fixture(); settledOpen();
    rerender(<Layout><SingleSelectMenu ref={handle} options={OPTIONS} {...change} /></Layout>);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(trigger()).toHaveFocus();
    if ('disabled' in change) {
      expect(trigger()).toHaveAttribute('aria-disabled', 'true');
      expect(handle.current!.show()).toBe(false);
    }
  });
});

describe('SingleSelectMenu placement and selection matrix', () => {
  it.each([2, 3, 4, 5])('keeps %i options inside the viewport and animates a signed aperture back to the actual anchor', count => {
    const width = count * SLOT_SIZE;
    const viewport = { left: 20, right: 620, top: 16, bottom: 500 };
    const { AUTO, START_TO_END, END_TO_START } = SingleSelectMenuExpansionDirection;
    const anchors = [
      { left: -24, top: -8, y: 16, leftAligned: 20, rightAligned: 20, auto: 20 },
      { left: 30, top: 100, y: 100, leftAligned: 30, rightAligned: 20, auto: 30 },
      { left: 522, top: 100, y: 100, leftAligned: 620 - width, rightAligned: 610 - width, auto: 610 - width },
      { left: 600, top: 484, y: 412, leftAligned: 620 - width, rightAligned: 620 - width, auto: 620 - width },
    ];
    for (const rtl of [false, true]) {
      for (const direction of [AUTO, START_TO_END, END_TO_START]) {
        for (const position of anchors) {
          const anchor = { ...position, right: position.left + SLOT_SIZE };
          const placement = resolvePopupPosition(anchor, viewport, width, rtl, direction)!;
          const alignLeft = rtl ? direction === END_TO_START : direction === START_TO_END;
          expect(placement).toEqual({
            x: direction === AUTO ? position.auto : alignLeft ? position.leftAligned : position.rightAligned,
            y: position.y,
          });
          const [top, right, bottom, left] = getApertureInsets(anchor.left - placement.x, anchor.top - placement.y, width, 0);
          expect([placement.x + left!, placement.y + top!, placement.x + width - right!, placement.y + SLOT_SIZE - bottom!]).toEqual([
            anchor.left, anchor.top, anchor.right, anchor.top + SLOT_SIZE,
          ]);
          expect(getApertureInsets(anchor.left - placement.x, anchor.top - placement.y, width, 1)).toEqual([0, 0, 0, 0]);
        }
        const center = { left: 450, right: 538, top: 100 };
        const wide = { ...viewport, right: 1000 };
        const alignLeft = rtl ? direction === END_TO_START : direction !== END_TO_START;
        expect(resolvePopupPosition(center, wide, width, rtl, direction)).toEqual({ x: alignLeft ? 450 : 538 - width, y: 100 });
      }
    }
  });
  it.each([2, 3, 4, 5])('gates the selection dot for every selection, focus and disabled mask with %i options', count => {
    for (let mask = 0; mask < 2 ** count; mask++) {
      const options = OPTIONS.slice(0, count).map((option, index) => ({ ...option, disabled: Boolean(mask & 2 ** index) }));
      for (let selected = 0; selected < count; selected++) {
        for (let focused = 0; focused < count; focused++) {
          for (const showDot of [false, true]) {
            for (const pressed of [false, true]) {
              const press = new Set(pressed ? [focused] : []);
              const suppress = pressed && focused !== selected && (mask & 2 ** focused) === 0;
              expect(getSelectionDotIndex(options, selected, press, showDot)).toBe(showDot && !suppress ? selected : -1);
            }
          }
        }
      }
    }
  });
  it.each([2, 3, 4, 5])('moves in physical and logical order without wrapping for all %i option indices', count => {
    for (const rtl of [false, true]) {
      const order = Array.from({ length: count }, (_, i) => rtl ? count - i - 1 : i);
      for (let i = 0; i < count; i++) {
        expect(nextOptionIndex(order[i]!, count, -1, rtl)).toBe(order[i - 1] ?? order[i]);
        expect(nextOptionIndex(order[i]!, count, 1, rtl)).toBe(order[i + 1] ?? order[i]);
        expect(nextOptionIndex(i, count, -1, false)).toBe(i === 0 ? i : i - 1);
        expect(nextOptionIndex(i, count, 1, false)).toBe(i === count - 1 ? i : i + 1);
      }
    }
  });
  it('floors a partial transition duration and keeps a 1ms minimum', () => {
    expect(revealDuration(1, 0.333)).toBe(133);
    expect(revealDuration(0, 0.333)).toBe(49);
    expect(revealDuration(0, 0.001)).toBe(1);
  });
});
