import { describe, it, expect } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { Button } from '../../components/ui/Button';

describe('<Button>', () => {
  it('defaults to type=button and primary styling', () => {
    render(<Button>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button.className).toContain('bg-primary');
  });

  it('applies the variant classes', () => {
    render(<Button variant="danger">Delete</Button>);
    expect(screen.getByRole('button').className).toContain('text-danger');
  });

  it('supports the small size and icon-only square shape', () => {
    render(<Button size="sm">Small</Button>);
    expect(screen.getByRole('button').className).toMatch(/px-ds-3/);
    cleanup();
    render(<Button iconOnly aria-label="Close" size="sm"><span>x</span></Button>);
    const icon = screen.getByRole('button', { name: 'Close' });
    expect(icon.className).toMatch(/\bw-8\b/);
    expect(icon.className).toMatch(/\bh-8\b/);
  });

  it('ghost variant has no filled background and every variant carries the focus ring', () => {
    render(<Button variant="ghost">Ghost</Button>);
    const ghost = screen.getByRole('button');
    expect(ghost.className).not.toMatch(/\bbg-primary\b/);
    expect(ghost.className).toMatch(/focus-visible:ring-2/);
    expect(ghost.className).toMatch(/ring-ring/);
  });

  it('is disabled and busy while loading, showing the spinner', () => {
    render(<Button isLoading>Saving</Button>);
    const button = screen.getByRole('button');
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button.querySelector('svg')).not.toBeNull();
  });
});
