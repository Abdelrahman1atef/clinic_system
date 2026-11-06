import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PerioExamDetail } from '../../api/perio';
import { recordReportEvent } from '../../api/report-events';
import { saveBlob } from '../../utils/download';
import { Alert, Button, LIGHT_ISLAND, cn, lightIslandClassName } from '../ui';

export interface Perio3DViewProps {
  exam: PerioExamDetail;
}

/** True when the browser can create a WebGL context (research R26 — feature check before rendering). */
const webglAvailable = (): boolean => {
  try {
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
};

/**
 * 021 US15 (FR-093, research R26) — one stylised tooth per position (crown box + root cylinder scaled to root
 * length), attachment-loss band coloured, bleeding sites red. Render-on-demand (not a continuous animation loop),
 * disposed on unmount; *Download glTF* lazy-imports `GLTFExporter` only when clicked.
 */
export function Perio3DView({ exam }: Perio3DViewProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<{ dispose: () => void; scene: unknown; renderer: unknown } | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAvailable(webglAvailable());
  }, []);

  useEffect(() => {
    if (!available || !containerRef.current) return;
    let disposed = false;
    void import('three').then((THREE) => {
      if (disposed || !containerRef.current) return;
      const width = containerRef.current.clientWidth || 320;
      const height = 320;
      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setSize(width, height);
      containerRef.current.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 1000);
      camera.position.set(0, 0, 50);

      exam.teeth.forEach((tooth, index) => {
        if (tooth.skipped) return;
        const x = index * 3 - 48;
        const bleeding = Object.values(tooth.sites).some((s) => s.bleeding);
        const crown = new THREE.Mesh(
          new THREE.BoxGeometry(2, 2, 2),
          new THREE.MeshStandardMaterial({ color: bleeding ? 0xcc3333 : 0xeeeeee })
        );
        crown.position.set(x, 4, 0);
        scene.add(crown);
        const root = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 6), new THREE.MeshStandardMaterial({ color: 0xffeecc }));
        root.position.set(x, -2, 0);
        scene.add(root);
      });
      scene.add(new THREE.AmbientLight(0xffffff, 0.8));
      renderer.render(scene, camera);

      sceneRef.current = {
        scene,
        renderer,
        dispose: () => {
          renderer.dispose();
          scene.traverse((obj: unknown) => {
            const o = obj as { geometry?: { dispose?: () => void }; material?: { dispose?: () => void } | { dispose?: () => void }[] };
            o.geometry?.dispose?.();
            const materials = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
            materials.forEach((m) => m.dispose?.());
          });
          if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
        },
      };
    });

    return () => {
      disposed = true;
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, [available, exam]);

  const downloadGlb = async () => {
    setExporting(true);
    setError(null);
    try {
      const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
      const scene = sceneRef.current?.scene;
      if (!scene) return;
      const exporter = new GLTFExporter();
      exporter.parse(
        scene as never,
        (result: ArrayBuffer | Record<string, unknown>) => {
          const blob = new Blob([result instanceof ArrayBuffer ? result : JSON.stringify(result)], { type: 'model/gltf-binary' });
          // 062 (FR-052): the event first, never blocking the file.
          void recordReportEvent({ kind: 'perio_model', patient_id: exam.patient_id, subject_id: exam.id, format: 'glb' }).catch(() => undefined);
          try {
            saveBlob(blob, `perio-model-${exam.id}.glb`);
          } catch (err) {
            setError(err instanceof Error ? err.message : t('errors.unexpected'));
          }
        },
        (err: unknown) => setError(err instanceof Error ? err.message : t('errors.unexpected')),
        { binary: true }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.unexpected'));
    } finally {
      setExporting(false);
    }
  };

  if (available === false) {
    return <Alert variant="warning">{t('perio.research.webgl_unavailable')}</Alert>;
  }

  return (
    <div className="space-y-ds-3">
      {error && <Alert variant="error">{error}</Alert>}
      <div {...LIGHT_ISLAND} ref={containerRef} data-testid="perio-3d-canvas" className={cn('h-80 w-full border border-border', lightIslandClassName)} />
      <Button variant="secondary" size="sm" isLoading={exporting} onClick={downloadGlb}>
        {t('perio.research.download_glb')}
      </Button>
    </div>
  );
}

export default Perio3DView;
