import { useEffect, useState } from 'react';
import i18n from 'i18next';
import * as authApi from '../api/auth';
import { setLocalLogHint } from '../api/connection';

/**
 * 079 (#358): what this installation is, asked once by the screens that are shown before anyone signs in.
 *
 * `null` until the answer arrives, and the answer is the only thing that turns on an offer: a sign-up link is shown when the
 * installation says it has one, not by default. That is the direction of the mistake worth avoiding - a clinic's own machine
 * showing *start a free trial* leads to a page whose route is refused there, which reads as a broken product rather than as an
 * offer that does not apply.
 *
 * A request that fails leaves it `null`, and the screen shows no offer. It is the same answer as a machine without a trial,
 * which is the safe one to be wrong about: nobody is promised something that is not there.
 */
export function useInstallation(): authApi.InstallationFacts | null {
  const [facts, setFacts] = useState<authApi.InstallationFacts | null>(null);

  useEffect(() => {
    let live = true;
    // `Promise.resolve()` first, so a stubbed API that answers nothing at all is a missing answer rather than a crash.
    void Promise.resolve()
      .then(() => authApi.installation())
      .then((answer) => {
        if (live && answer) {
          setFacts(answer);
          // 079 (#358): a clinic's own machine keeps its server errors in a file and has nobody to send them to, so the sentence under a 5xx names it.
          setLocalLogHint(answer.profile === 'local' ? i18n.t('errors.local_log_hint') : null);
        }
      })
      .catch(() => {
        /* no answer: no offer */
      });
    return () => {
      live = false;
    };
  }, []);

  return facts;
}
