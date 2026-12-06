import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Position } from '@xyflow/react';

let mockZoom = 1;

vi.mock('@xyflow/react', async () => {
  const actual = await vi.importActual<typeof import('@xyflow/react')>('@xyflow/react');
  return {
    ...actual,
    BaseEdge: () => null,
    EdgeLabelRenderer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    useStore: (selector: (s: { transform: [number, number, number] }) => unknown) =>
      selector({ transform: [0, 0, mockZoom] }),
  };
});

import {
  DependencyEdge,
  EDGE_LABEL_MAX_WIDTH_PX,
  type DependencyFlowEdge,
} from '../DependencyEdge.tsx';
import type { EdgeProps } from '@xyflow/react';

describe('DependencyEdge inline label editing', () => {
  it('opens inline editor when clicking the edge label and saves relationType and label', () => {
    const onUpdate = vi.fn();
    const onDelete = vi.fn();

    const props: EdgeProps<DependencyFlowEdge> = {
      id: 'edge-1',
      source: 'c1',
      target: 'c2',
      sourceX: 0,
      sourceY: 0,
      targetX: 200,
      targetY: 0,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: {
        relationType: 'blocks',
        onUpdate,
        onDelete,
      },
    };

    render(
      <div>
        <DependencyEdge {...props} />
      </div>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit edge blocks' }));

    fireEvent.change(screen.getByLabelText('Edge relation type'), {
      target: { value: 'causes' },
    });
    fireEvent.change(screen.getByLabelText('Edge label'), {
      target: { value: 'triggers event' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save edge changes' }));

    expect(onUpdate).toHaveBeenCalledWith('edge-1', {
      relationType: 'causes',
      styleVariant: 'solid',
      label: 'triggers event',
    });
  });

  it('hides edge label pill when zoomed far out (zoom < 0.45)', () => {
    mockZoom = 0.3;
    const props: EdgeProps<DependencyFlowEdge> = {
      id: 'edge-2',
      source: 'c1',
      target: 'c2',
      sourceX: 0,
      sourceY: 0,
      targetX: 200,
      targetY: 0,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: {
        relationType: 'blocks',
        onDelete: vi.fn(),
      },
    };

    render(
      <div>
        <DependencyEdge {...props} />
      </div>
    );

    expect(screen.queryByRole('button', { name: 'Edit edge blocks' })).not.toBeInTheDocument();
    mockZoom = 1;
  });

  it('caps edge label pill width to 80% of card width and enables multiline wrapping', () => {
    const longLabel =
      'This is a very long edge description that exceeds eighty percent of the card width';
    const props: EdgeProps<DependencyFlowEdge> = {
      id: 'edge-long',
      source: 'c1',
      target: 'c2',
      sourceX: 0,
      sourceY: 0,
      targetX: 300,
      targetY: 0,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: {
        relationType: 'relates_to',
        label: longLabel,
        onDelete: vi.fn(),
      },
    };

    render(
      <div>
        <DependencyEdge {...props} />
      </div>
    );

    const pill = screen.getByTestId('edge-label-pill');
    expect(EDGE_LABEL_MAX_WIDTH_PX).toBe(205);
    expect(pill).toHaveStyle({ maxWidth: '205px' });
    const labelButton = screen.getByRole('button', {
      name: `Edit edge ${longLabel} (relates_to)`,
    });
    expect(labelButton.className).toContain('whitespace-normal');
    expect(labelButton.className).toContain('break-words');
  });
});
