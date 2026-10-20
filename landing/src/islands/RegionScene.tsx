import { WorkspaceScene, type SceneProps } from './workspace/WorkspaceScene';

/**
 * 033 (MVP v1.28 G28): the workspace scene of any specialty without a picture of its own yet — a soft glow with
 * concentric rings, the cards assembling around it. A second specialty (036) can register its own scene beside it.
 */
export function RegionScene(props: SceneProps) {
  return (
    <WorkspaceScene
      {...props}
      picture={(ref) => (
        <svg ref={ref} viewBox="0 0 200 200" className="anatomy-arch mx-auto w-full max-w-60" aria-hidden="true">
          <circle cx="100" cy="100" r="34" className="fill-scene-region/40 stroke-scene-region-active" strokeWidth={2} />
          <circle cx="100" cy="100" r="58" className="fill-none stroke-scene-line/40" strokeWidth={1.5} strokeDasharray="3 6" />
          <circle cx="100" cy="100" r="84" className="fill-none stroke-scene-line/20" strokeWidth={1} />
        </svg>
      )}
    />
  );
}

export default RegionScene;
