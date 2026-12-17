import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DEFAULT_PROJECT_ID, type Board, type Project } from '@ariadeck/core';
import { useBoardStore } from '../../store/useBoardStore.ts';
import { ProjectManagerModal } from '../ProjectManagerModal.tsx';

const NOW = '2026-01-01T00:00:00.000Z';

const sampleProjects: Project[] = [
  {
    id: DEFAULT_PROJECT_ID,
    name: 'Default',
    description: 'Built-in default project',
    color: null,
    sortOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  },
  {
    id: 'proj-repo',
    name: 'External Repo',
    description: 'Shared repo boards',
    color: '#10b981',
    sortOrder: 1,
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  },
];

const sampleBoards: Board[] = [
  {
    id: 'b1',
    projectId: 'proj-repo',
    title: 'Repo Architecture',
    description: '',
    boardType: 'flat',
    isArchived: false,
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  },
];

describe('ProjectManagerModal', () => {
  beforeEach(() => {
    useBoardStore.setState({
      projectModalOpen: true,
      projects: sampleProjects,
      boards: sampleBoards,
      activeProjectId: DEFAULT_PROJECT_ID,
    });
  });

  it('creates, edits, exports, imports, and deletes non-default projects with reassignment', async () => {
    const createProjectSpy = vi.fn().mockResolvedValue(sampleProjects[1]);
    const updateProjectSpy = vi.fn().mockResolvedValue(sampleProjects[1]);
    const deleteProjectSpy = vi.fn().mockResolvedValue(true);
    const exportProjectJsonSpy = vi.fn().mockResolvedValue(null);
    const importProjectJsonSpy = vi.fn().mockResolvedValue(null);

    useBoardStore.setState({
      createProject: createProjectSpy,
      updateProject: updateProjectSpy,
      deleteProject: deleteProjectSpy,
      exportProjectJson: exportProjectJsonSpy,
      importProjectJson: importProjectJsonSpy,
    });

    render(<ProjectManagerModal />);

    // Default project delete button is disabled
    expect(screen.getByRole('button', { name: 'Delete project Default' })).toBeDisabled();

    // Create a new project with color swatch
    fireEvent.change(screen.getByLabelText('New project name'), {
      target: { value: 'Kernel Subsystem' },
    });
    fireEvent.change(screen.getByLabelText('New project description'), {
      target: { value: 'Tracing plans' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Project color #10b981' }));
    fireEvent.click(screen.getByRole('button', { name: /Create Project/i }));

    await waitFor(() => {
      expect(createProjectSpy).toHaveBeenCalledWith({
        name: 'Kernel Subsystem',
        description: 'Tracing plans',
        color: '#10b981',
      });
    });

    // Edit project
    fireEvent.click(screen.getByRole('button', { name: 'Edit project External Repo' }));
    fireEvent.change(screen.getByLabelText('Edit project name'), {
      target: { value: 'External Repo v2' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save/i }));
    await waitFor(() => {
      expect(updateProjectSpy).toHaveBeenCalledWith('proj-repo', {
        name: 'External Repo v2',
        description: 'Shared repo boards',
        color: '#10b981',
      });
    });

    // Export project JSON with archived checkbox toggled
    fireEvent.click(screen.getByLabelText('Include archived boards in project export'));
    fireEvent.click(screen.getByRole('button', { name: 'Export project External Repo' }));
    expect(exportProjectJsonSpy).toHaveBeenCalledWith('proj-repo', true);

    // Import project JSON in merge mode
    fireEvent.click(screen.getByLabelText('Merge boards into existing project'));
    fireEvent.change(screen.getByLabelText('Merge target project'), {
      target: { value: 'proj-repo' },
    });
    const fileInput = screen.getByLabelText('Import project JSON file');
    const mockFile = {
      name: 'ariadeck-project-external-repo.json',
      type: 'application/json',
      text: vi.fn().mockResolvedValue('{"format":"ariadeck-project","schemaVersion":1}'),
    };
    fireEvent.change(fileInput, { target: { files: [mockFile] } });

    await waitFor(() => {
      expect(importProjectJsonSpy).toHaveBeenCalledWith(
        '{"format":"ariadeck-project","schemaVersion":1}',
        { mode: 'merge', targetProjectId: 'proj-repo' }
      );
    });

    // Delete non-default project with confirmation
    fireEvent.click(screen.getByRole('button', { name: 'Delete project External Repo' }));
    expect(deleteProjectSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    expect(deleteProjectSpy).toHaveBeenCalledWith('proj-repo', DEFAULT_PROJECT_ID);
  });
});
