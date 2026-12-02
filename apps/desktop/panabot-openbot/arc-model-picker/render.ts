import { createElement } from 'react';
import { createRoot } from 'react-dom/client';

import type { ModelPickerProps } from './model-picker';
import { ModelPicker } from './model-picker';

export function mountModelPicker(element: HTMLElement) {
  const root = createRoot(element);
  return {
    dispose: () => root.unmount(),
    draw: (props: ModelPickerProps) => root.render(createElement(ModelPicker, props)),
  };
}
