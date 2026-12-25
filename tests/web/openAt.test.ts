import { describe, expect, it } from 'vitest';
import { whereToOpen } from '../../web/src/lib/openAt';

const visit = (over: Partial<Parameters<typeof whereToOpen>[0]> = {}) =>
  whereToOpen({ from: '/', to: '/github', hash: '', isBackOrForward: false, ...over });

describe('where a page opens', () => {
  it('goes straight to the section its address names', () => {
    expect(visit({ hash: '#commands' })).toEqual({ section: 'commands', isSmooth: false });
  });

  it('glides to a section of the page already open, also a second time', () => {
    expect(visit({ from: '/github', hash: '#commands' })).toEqual({ section: 'commands', isSmooth: true });
  });

  it('finds the section on the first visit and after going back', () => {
    expect(visit({ from: null, hash: '#fix', isBackOrForward: true })).toEqual({ section: 'fix', isSmooth: false });
  });

  it('opens a new page at its top', () => {
    expect(visit()).toBe('top');
    expect(visit({ hash: '#' })).toBe('top');
  });

  it('leaves the position alone on the way back and on the same page', () => {
    expect(visit({ isBackOrForward: true })).toBe('stay');
    expect(visit({ from: '/github' })).toBe('stay');
  });

  it('never moves the dashboard, whose # can hold something else', () => {
    expect(visit({ to: '/dashboard/runs', hash: '#token=x' })).toBe('stay');
  });
});
