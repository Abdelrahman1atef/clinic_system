import { Children, Fragment, cloneElement, isValidElement } from 'react';
import type { HTMLAttributes, MouseEvent, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from 'react';
import { cn } from './cn';
import { Avatar } from './Avatar';

// Table primitives (reference: .custom-table, .table-user, .table-actions, .table-empty).

interface TableProps extends HTMLAttributes<HTMLTableElement> {
  /** Number of records preceding this page. */
  rowOffset?: number;
  numbered?: boolean;
  /** Put both horizontal and vertical scrolling on the table wrapper (for sticky table headers). */
  scrollContainerClassName?: string;
}

type TableChildProps = { children?: ReactNode; colSpan?: number };

function mapTableChildren(children: ReactNode, transform: (child: ReactNode) => ReactNode): ReactNode {
  return Children.map(children, (child) =>
    isValidElement<TableChildProps>(child) && child.type === Fragment
      ? cloneElement(child, {}, mapTableChildren(child.props.children, transform))
      : transform(child),
  );
}

// The wrapper lets wide tables scroll inside their card instead of widening the page.
export const Table = ({ className = '', children, rowOffset = 0, numbered = true, scrollContainerClassName = '', ...props }: TableProps) => {
  let rowNumber = rowOffset;
  let hasNumberHeader = false;
  const content = numbered ? mapTableChildren(children, (section) => {
    if (!isValidElement<TableChildProps>(section)) return section;
    const isHeader = section.type === TableHead || section.type === 'thead';
    if (!isHeader && section.type !== TableBody && section.type !== 'tbody') return section;

    return cloneElement(section, {}, mapTableChildren(section.props.children, (row) => {
      if (!isValidElement<TableChildProps>(row)) return row;
      if (row.type === TableEmpty) return cloneElement(row, { colSpan: (row.props.colSpan ?? 1) + 1 });
      if (row.type !== TableRow && row.type !== 'tr') return row;

      const cells = Children.toArray(row.props.children);
      if (cells.length === 1 && isValidElement<TableChildProps>(cells[0]) && cells[0].props.colSpan) {
        return cloneElement(row, {}, cloneElement(cells[0], { colSpan: cells[0].props.colSpan + 1 }));
      }
      if (isHeader) {
        const numberHeader = <RowNumberHeader>{hasNumberHeader ? null : '#'}</RowNumberHeader>;
        hasNumberHeader = true;
        return cloneElement(row, {}, numberHeader, row.props.children);
      }
      return cloneElement(row, {}, <RowNumberCell rowNumber={++rowNumber} />, row.props.children);
    }));
  }) : children;

  return (
    <div className={cn('w-full min-h-0 flex-1 overflow-auto', scrollContainerClassName)}>
      <table className={cn('w-full border-collapse text-start', className)} {...props}>
        {content}
      </table>
    </div>
  );
};

export const TableHead = ({ className = '', children, ...props }: HTMLAttributes<HTMLTableSectionElement>) => (
  <thead className={cn('bg-table-header', className)} {...props}>
    {children}
  </thead>
);

export const TableBody = ({ className = '', children, ...props }: HTMLAttributes<HTMLTableSectionElement>) => (
  <tbody className={className} {...props}>
    {children}
  </tbody>
);

const ROW_CONTROL = [
  'a', 'button', 'input', 'select', 'textarea', 'label', 'summary', 'audio[controls]', 'video[controls]',
  '[contenteditable]', '[tabindex]', '[role="button"]', '[role="link"]', '[role="checkbox"]', '[data-row-control]',
].join(',');

interface RecordRowProps {
  /** Delegate ordinary row clicks to the row's native link or button with data-row-details. */
  openOnClick?: boolean;
}

const DETAIL_CONTROL = 'a[href][data-row-details]:not([aria-disabled="true"]),button[data-row-details]:not(:disabled,[aria-disabled="true"])';
const DETAIL_CURSOR = 'has-[[data-row-details]:not(:disabled,[aria-disabled=true])]:cursor-pointer';

const openDetails = (event: MouseEvent<HTMLElement>) => {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const { currentTarget: row, target } = event;
  if (!(target instanceof Element) || target.closest('tr,li') !== row || target.closest(ROW_CONTROL)) return;
  if (row.ownerDocument.getSelection()?.isCollapsed === false) return;
  const action = row.querySelector<HTMLElement>(DETAIL_CONTROL);
  if (action?.closest('tr,li') === row) action.click();
};

export const TableRow = ({
  className = '', children, onClick, openOnClick = false, ...props
}: HTMLAttributes<HTMLTableRowElement> & RecordRowProps) => (
  <tr
    className={cn('transition-colors duration-fast hover:bg-surface-subtle', openOnClick && DETAIL_CURSOR, className)}
    onClick={openOnClick ? (event) => { onClick?.(event); openDetails(event); } : onClick}
    {...props}
  >
    {children}
  </tr>
);

export interface RecordListItemProps extends Omit<HTMLAttributes<HTMLLIElement>, 'onClick'> {
  /**
   * `false` when the row prints its own number (a lesion's `#3`, a finding's order), so the list's position counter is not drawn
   * beside it. The row keeps its place in the list either way - only the marker the stylesheet adds is suppressed.
   */
  numbered?: boolean;
}

export const RecordListItem = ({ className, numbered = true, ...props }: RecordListItemProps) => (
  <li
    {...props}
    data-row-number={numbered ? undefined : 'own'}
    className={cn('record-list-item', DETAIL_CURSOR, className)}
    onClick={openDetails}
  />
);

export interface TableHeaderCellProps extends Omit<ThHTMLAttributes<HTMLTableCellElement>, 'align'> {
  align?: 'start' | 'end';
}

/** Leading table column for the row's position in its current result set. */
export const RowNumberHeader = ({ children, className = '' }: { children?: ReactNode; className?: string }) => (
  <TableHeaderCell className={cn('w-12 text-start tabular-nums', className)}>{children}</TableHeaderCell>
);

export const RowNumberCell = ({ rowNumber, className = '' }: { rowNumber: number; className?: string }) => (
  <TableCell className={cn('w-12 text-start tabular-nums text-text-secondary', className)}>{rowNumber}</TableCell>
);

export const TableHeaderCell = ({ align = 'start', className = '', children, ...props }: TableHeaderCellProps) => (
  <th
    scope="col"
    className={cn(
      'sticky top-0 z-10 whitespace-nowrap border-b border-border bg-table-header px-ds-5 py-ds-3 text-[12px] font-semibold tracking-[0.2px] text-text-secondary',
      align === 'end' ? 'text-end' : 'text-start',
      className
    )}
    {...props}
  >
    {children}
  </th>
);

export interface TableCellProps extends Omit<TdHTMLAttributes<HTMLTableCellElement>, 'align'> {
  align?: 'start' | 'end';
}

export const TableCell = ({ align = 'start', className = '', children, ...props }: TableCellProps) => (
  <td
    className={cn('h-[46px] border-b border-table-header px-ds-5 py-ds-2 text-md text-text', align === 'end' ? 'text-end' : 'text-start', className)}
    {...props}
  >
    {children}
  </td>
);

export interface AvatarCellProps {
  name: string;
  sub?: string;
  src?: string;
  gender?: string | null;
}

export const AvatarCell = ({ name, sub, src, gender }: AvatarCellProps) => (
  <div className="flex min-w-0 items-center gap-ds-2">
    <Avatar size="sm" name={name} src={src} gender={gender} />
    <div className="min-w-0">
      <div className="truncate text-md font-medium text-text" title={name}>
        {name}
      </div>
      {sub && (
        <div className="truncate text-[12px] text-text-secondary" title={sub}>
          {sub}
        </div>
      )}
    </div>
  </div>
);

export const TableActions = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={cn('flex items-center justify-end gap-1 whitespace-nowrap', className)}>{children}</div>
);

export interface TableEmptyProps {
  message: string;
  colSpan: number;
  icon?: ReactNode;
}

export const TableEmpty = ({ message, colSpan, icon }: TableEmptyProps) => (
  <tr>
    <td colSpan={colSpan} className="py-ds-8 text-center text-md text-text-secondary">
      <div className="flex flex-col items-center gap-ds-2">
        {icon && <span className="text-text-faint [&>svg]:h-6 [&>svg]:w-6" aria-hidden="true">{icon}</span>}
        <span>{message}</span>
      </div>
    </td>
  </tr>
);

export interface TableCardProps {
  title?: string;
  actions?: ReactNode;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}

// Card wrapper with a header bar and horizontal scroll (reference: .table-card, .table-card-header).
export const TableCard = ({ title, actions, footer, className = '', children }: TableCardProps) => (
  <section className={cn('overflow-hidden rounded-lg border border-border bg-surface shadow-xs', className)}>
    {(title || actions) && (
      <header className="flex h-[44px] items-center gap-ds-2 border-b border-border bg-table-header px-ds-5">
        {title && <h2 className="m-0 text-sm font-bold text-text">{title}</h2>}
        {actions && <div className="ms-auto flex items-center gap-ds-2">{actions}</div>}
      </header>
    )}
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    {footer && <footer className="border-t border-border px-ds-5 py-ds-3">{footer}</footer>}
  </section>
);
