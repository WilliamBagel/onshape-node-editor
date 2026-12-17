/**
 * Frame collapse removal + selected-node connection raise (jsdom, fast).
 * Run with: pnpm run test:ui
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import FrameNodeView from '../../customization/FrameNodeView.vue';
import OutlineConnection from '../../customization/OutlineConnection.vue';
import { FrameNode } from '../../rete/nodes/framenode';
import { CONNECTION_RAISED_CLASS, setSelectedNodeIds } from '../../rete/modified-rete/connection-raise';

afterEach(() => {
  setSelectedNodeIds([]);
  document.body.innerHTML = '';
});

function connectionData(source: string, target: string, id: string) {
  return {
    id,
    source,
    target,
    sourceOutput: 'out',
    targetInput: 'in',
    sourceType: '',
    targetType: '',
    snapped: false,
    styleSettings: undefined,
  };
}

describe('frame view: collapse controls and keyboard editing', () => {
  it('renders an accessible collapse toggle and updates its state', async () => {
    const frame = new FrameNode('Finishing');
    const wrapper = mount(FrameNodeView, { props: { data: frame, width: 320, height: 200 } });
    const toggle = wrapper.get('.frame-collapse-toggle');
    expect(toggle.attributes('aria-label')).toBe('Collapse frame');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(wrapper.find('[data-testid="frame-stack"]').exists()).toBe(false);
    expect(wrapper.get('input[type="color"]').attributes('aria-label')).toBe('Frame colour');
    await toggle.trigger('click');
    await nextTick();
    expect(frame.collapsed).toBe(true);
    expect(wrapper.get('.frame-collapse-toggle').attributes('aria-label')).toBe('Expand frame');
    expect(wrapper.get('.frame-collapse-toggle').attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('[data-testid="frame-stack"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('focuses the title editor on double-click and commits on Enter', async () => {
    const frame = new FrameNode('Finishing');
    const wrapper = mount(FrameNodeView, { props: { data: frame, width: 320, height: 200 }, attachTo: document.body });
    await wrapper.get('.frame-title').trigger('dblclick');
    await nextTick();
    const input = wrapper.get('.frame-title-edit').element as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    await wrapper.get('.frame-title-edit').setValue('Polished');
    await wrapper.get('.frame-title-edit').trigger('keydown.enter');
    expect(frame.label).toBe('Polished');
    wrapper.unmount();
  });

  it('restores the original title when editing is cancelled with Escape', async () => {
    const frame = new FrameNode('Finishing');
    const wrapper = mount(FrameNodeView, { props: { data: frame, width: 320, height: 200 } });
    await wrapper.get('.frame-title').trigger('dblclick');
    await wrapper.get('.frame-title-edit').setValue('Discard me');
    await wrapper.get('.frame-title-edit').trigger('keydown.esc');
    expect(frame.label).toBe('Finishing');
    expect(wrapper.get('.frame-title').text()).toBe('Finishing');
    wrapper.unmount();
  });
});

describe('connection view: selected-node raise class', () => {
  it('applies connection-node-selected only to incident connections, then clears it', async () => {
    const incident = mount(OutlineConnection, {
      props: { data: connectionData('n1', 'n2', 'c1'), start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, path: 'M0 0 L10 0' },
    });
    const unrelated = mount(OutlineConnection, {
      props: { data: connectionData('n3', 'n4', 'c2'), start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, path: 'M0 0 L10 0' },
    });
    expect(incident.classes()).not.toContain(CONNECTION_RAISED_CLASS);
    expect(unrelated.classes()).not.toContain(CONNECTION_RAISED_CLASS);

    setSelectedNodeIds(['n1']);
    await nextTick();
    expect(incident.classes()).toContain(CONNECTION_RAISED_CLASS);
    expect(unrelated.classes()).not.toContain(CONNECTION_RAISED_CLASS);

    // Deselect (empty selection): the boost must clear.
    setSelectedNodeIds([]);
    await nextTick();
    expect(incident.classes()).not.toContain(CONNECTION_RAISED_CLASS);
    incident.unmount();
    unrelated.unmount();
  });
});
