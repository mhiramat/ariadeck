import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DEFAULT_PROJECT_ID } from '@ariadeck/core';
import { createMobileStore, useMobileStore } from '../../store/useMobileStore.ts';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter.ts';
import { MobileHeader } from '../MobileHeader.tsx';

describe('Android Project Switching and Board Management', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await useMobileStore.getState().initialize();
    useMobileStore.setState({ activeProjectId: DEFAULT_PROJECT_ID });
  });

  it('migrates legacy localStorage boards without projects into Default and persists new projects', async () => {
    window.localStorage.setItem(
      'legacy_mobile_key',
      JSON.stringify({
        boards: [
          {
            id: 'legacy-1',
            title: 'Legacy Board',
            description: '',
            boardType: 'flow',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            updatedByDeviceId: 'old',
            version: 1,
            deletedAt: null,
          },
        ],
        cards: [],
        edges: [],
        attachments: [],
        conflicts: [],
      })
    );

    const store = createMobileStore(new LocalStorageAdapter('legacy_mobile_key'));
    await store.getState().initialize();
    expect(store.getState().projects.some((p) => p.id === DEFAULT_PROJECT_ID)).toBe(true);
    expect(store.getState().boards[0]?.projectId).toBe(DEFAULT_PROJECT_ID);

    const created = await store.getState().createProject({ name: 'Field Work', color: '#10b981' });
    expect(created).not.toBeNull();

    // Reload from same localStorage key
    const reloaded = createMobileStore(new LocalStorageAdapter('legacy_mobile_key'));
    await reloaded.getState().initialize();
    expect(reloaded.getState().projects.some((p) => p.name === 'Field Work')).toBe(true);
  });

  it('creates projects, filters header boards, and manages boards inside MobileBoardManagerModal', async () => {
    render(<MobileHeader />);

    fireEvent.click(screen.getByRole('button', { name: 'Open project and board manager' }));
    expect(screen.getByRole('dialog', { name: 'Project and Board Manager' })).toBeInTheDocument();

    // Create a new project
    fireEvent.change(screen.getByLabelText('Mobile new project name'), {
      target: { value: 'Repo Alpha' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add Project/i }));

    await waitFor(() => {
      expect(useMobileStore.getState().projects.some((p) => p.name === 'Repo Alpha')).toBe(true);
    });
    expect(useMobileStore.getState().activeBoardId).toBeNull();

    // Switch to Boards tab and create a board in Repo Alpha
    fireEvent.click(screen.getByRole('button', { name: /^Boards \(/i }));
    fireEvent.change(screen.getByLabelText('Mobile quick board title'), {
      target: { value: 'Alpha Sprint' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add Board/i }));

    await waitFor(() => {
      expect(useMobileStore.getState().boards.some((b) => b.title === 'Alpha Sprint')).toBe(true);
    });

    // Duplicate & Archive & Confirm Delete
    fireEvent.click(screen.getByRole('button', { name: 'Mobile duplicate Alpha Sprint' }));
    await waitFor(() => {
      expect(
        useMobileStore.getState().boards.some((b) => b.title === 'Alpha Sprint (Copy)')
      ).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Mobile delete Alpha Sprint (Copy)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    await waitFor(() => {
      expect(
        useMobileStore.getState().boards.some((b) => b.title === 'Alpha Sprint (Copy)')
      ).toBe(false);
    });

    // Export project JSON from Projects tab
    fireEvent.click(screen.getByRole('button', { name: /^Projects \(/i }));
    const exported = await useMobileStore
      .getState()
      .exportProjectJson(useMobileStore.getState().activeProjectId);
    expect(exported?.boardCount).toBe(1);
    expect(exported?.filename).toBe('ariadeck-project-repo-alpha.json');
  });
});
