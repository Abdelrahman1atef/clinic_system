import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { Perio3DView } from '../../../components/perio/Perio3DView';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { examDetail } from './fixtures';
import * as reportEventsApi from '../../../api/report-events';
import { saveBlob } from '../../../utils/download';

vi.mock('../../../api/report-events');
vi.mock('../../../utils/download', () => ({ saveBlob: vi.fn() }));

/**
 * `three` is not installed for the tests' runtime path we care about here — the component lazy-imports it, so we
 * mock the module to keep the test fast and free of a real WebGL context. The glTF exporter is mocked separately
 * to assert it is imported lazily (only once the download button is clicked).
 */
const disposeSpy = vi.fn();
vi.mock('three', () => {
  class FakeObject3D {
    position = { set: vi.fn() };
    traverse(cb: (obj: unknown) => void) {
      cb(this);
    }
  }
  class FakeScene extends FakeObject3D {
    add = vi.fn();
    traverse(cb: (obj: unknown) => void) {
      cb(this);
    }
  }
  class FakeRenderer {
    domElement = document.createElement('canvas');
    setSize = vi.fn();
    render = vi.fn();
    dispose = disposeSpy;
  }
  return {
    WebGLRenderer: FakeRenderer,
    Scene: FakeScene,
    PerspectiveCamera: class {
      position = { set: vi.fn() };
    },
    Mesh: class extends FakeObject3D {},
    BoxGeometry: class {},
    CylinderGeometry: class {},
    MeshStandardMaterial: class {
      dispose = vi.fn();
    },
    AmbientLight: class {},
  };
});

const exportParse = vi.fn((_scene: unknown, onDone: (result: ArrayBuffer) => void) => onDone(new ArrayBuffer(8)));
vi.mock('three/examples/jsm/exporters/GLTFExporter.js', () => ({
  GLTFExporter: class {
    parse = exportParse;
  },
}));

const originalCreateElement = document.createElement.bind(document);

describe('<Perio3DView>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    disposeSpy.mockClear();
    exportParse.mockClear();
    vi.mocked(saveBlob).mockClear();
    vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('falls back to a message when WebGL is unavailable', async () => {
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = originalCreateElement(tag);
      if (tag === 'canvas') (el as HTMLCanvasElement).getContext = (() => null) as never;
      return el;
    });

    renderPage(<Perio3DView exam={examDetail()} />);
    expect(await screen.findByText('3D view is unavailable in this browser')).toBeInTheDocument();
  });

  it('renders the canvas and does not import the glTF exporter until Download is clicked', async () => {
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = originalCreateElement(tag);
      if (tag === 'canvas') (el as HTMLCanvasElement).getContext = (() => ({})) as never;
      return el;
    });

    renderPage(<Perio3DView exam={examDetail()} />);
    await waitFor(() => expect(screen.getByTestId('perio-3d-canvas')).toBeInTheDocument());
    expect(exportParse).not.toHaveBeenCalled();

    const button = screen.getByRole('button', { name: 'Download glTF model' });
    await import('@testing-library/user-event').then(({ default: userEvent }) => userEvent.click(button));
    await waitFor(() => expect(exportParse).toHaveBeenCalled());
  });

  // 062 (FR-052): the GLB download is recorded (audit print) before the file is saved, and never blocks it.
  it('records the perio_model report event, then saves the GLB through saveBlob', async () => {
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = originalCreateElement(tag);
      if (tag === 'canvas') (el as HTMLCanvasElement).getContext = (() => ({})) as never;
      return el;
    });
    const exam = examDetail();
    renderPage(<Perio3DView exam={exam} />);
    await waitFor(() => expect(screen.getByTestId('perio-3d-canvas')).toBeInTheDocument());
    await import('@testing-library/user-event').then(({ default: userEvent }) => userEvent.click(screen.getByRole('button', { name: 'Download glTF model' })));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), `perio-model-${exam.id}.glb`));
    expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith({ kind: 'perio_model', patient_id: exam.patient_id, subject_id: exam.id, format: 'glb' });
    expect(vi.mocked(reportEventsApi.recordReportEvent).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(saveBlob).mock.invocationCallOrder[0]);
  });
});
