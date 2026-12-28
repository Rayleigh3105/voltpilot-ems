import { useEffect, useState } from 'react';
import { benachrichtigungenApi } from './benachrichtigungenApi';

/**
 * Hat der Server Push eingerichtet (`zustellwege/angebot`: `webpush`, ein öffentlicher Schlüssel liegt vor)? Solange das nicht feststeht oder nein ist, bietet das
 * Portal Push nicht an: ein Knopf, der erst nach dem Klick sagt „noch nicht eingerichtet“, ist eine Sackgasse (VOE-165).
 * `null` heißt: noch nicht gelesen. Ein Lesefehler zählt als „nicht eingerichtet“, damit nie ein toter Knopf entsteht.
 */
export function usePushEingerichtet(): boolean | null {
  const [da, setDa] = useState<boolean | null>(null);
  useEffect(() => {
    let aktiv = true;
    benachrichtigungenApi
      .angebot()
      .then((a) => aktiv && setDa(a.webpush))
      .catch(() => aktiv && setDa(false));
    return () => {
      aktiv = false;
    };
  }, []);
  return da;
}
