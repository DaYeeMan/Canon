// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from './App';

beforeEach(() => window.history.replaceState(null, '', '/'));
afterEach(cleanup);

describe('Canon pilot shell', () => {
  it('shows the fictional season and episodes without signing in', () => {
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: 'Small Hours' })).toBeTruthy();
    expect(screen.getByText('Synthetic data only')).toBeTruthy();
    const episodes = within(screen.getByRole('list', { name: 'Episodes' }));
    expect(episodes.getAllByRole('listitem')).toHaveLength(3);
  });

  it('opens a synthetic episode and navigates back to its season', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('link', { name: 'A Quiet Sunday' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'A Quiet Sunday' })).toBeTruthy();
    expect(screen.getByText('Coffee, rain, and nowhere to be.')).toBeTruthy();
    expect(screen.getByText('Text-only episode')).toBeTruthy();
    expect(window.location.hash).toBe('#/episode/a-quiet-sunday');
    fireEvent.click(screen.getByRole('link', { name: 'Back to Small Hours' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Small Hours' })).toBeTruthy();
  });

  it('opens an episode from a direct link', () => {
    window.history.replaceState(null, '', '/#/episode/blue-hour');
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: 'Blue Hour' })).toBeTruthy();
  });

  it('offers a way back when an episode link does not exist', () => {
    window.history.replaceState(null, '', '/#/episode/missing');
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: 'Episode not found' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to Small Hours' })).toBeTruthy();
  });
});
