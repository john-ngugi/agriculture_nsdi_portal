import type { ComponentType } from 'react';
import { ChartColumn } from '@carbon/icons-react';

/** Stands in for a chart or panel with nothing to show yet, at the same height so the layout doesn't jump */
export default function EmptyState({ title, text, height = 320, icon: Icon = ChartColumn }: {
  title: string;
  text?: string;
  height?: number | string;
  icon?: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;
}) {
  return (
    <div className="empty-state" style={{ minHeight: height }} role="status">
      <Icon size={32} aria-hidden />
      <p className="empty-state__title">{title}</p>
      {text && <p className="empty-state__text">{text}</p>}
    </div>
  );
}
