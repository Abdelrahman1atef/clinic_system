import { ARCH_VIEW, archOutlines, archTeeth, toothPath } from './explorer/anatomy';
import { WorkspaceScene, type SceneProps } from './workspace/WorkspaceScene';

/**
 * 033 (MVP v1.28 G28; LANDING §5 S4/S5a): the workspace scene of Dentistry and its sub-specialties — the zoomed mouth
 * becomes a stylised 32-tooth arch around which the workspace assembles.
 */
const TEETH = archTeeth();
const LINES = archOutlines(TEETH);

export function DentalArchScene(props: SceneProps) {
  return (
    <WorkspaceScene
      {...props}
      picture={(ref) => (
        <svg ref={ref} viewBox={ARCH_VIEW.join(' ')} className="anatomy-arch mx-auto w-full max-w-72" aria-hidden="true">
          <path className="fill-none stroke-scene-line/40" strokeWidth={3} strokeDasharray="4 6" d={LINES.jaw} />
          <path className="fill-none stroke-scene-region/50" strokeWidth={22} strokeLinecap="round" d={LINES.gumsUpper} />
          <path className="fill-none stroke-scene-region/50" strokeWidth={22} strokeLinecap="round" d={LINES.gumsLower} />
          {TEETH.map((tooth) => (
            <path key={tooth.n} className="fill-scene-glass stroke-scene-line" strokeWidth={1} transform={`rotate(${tooth.angle.toFixed(1)} ${tooth.cx.toFixed(1)} ${tooth.cy.toFixed(1)})`} d={toothPath(tooth)} />
          ))}
        </svg>
      )}
    />
  );
}

export default DentalArchScene;
