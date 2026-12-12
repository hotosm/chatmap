import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FormattedMessage } from 'react-intl';

import { ShareDialog } from '../Permissions';

/**
 * The general access of a map (Private, Public) as a button that opens who
 * has access to it, to its owner and to who manages its people.
 *
 * @param {string} sharing "private" or "public", as the map was read
 * @param {object} mapData The map, with its id, name and what the person can do
 */
function ShareButton({ sharing, mapData }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(sharing);

  // A map read again tells its access again
  useEffect(() => setShown(sharing), [sharing]);

  return (
    <>
      <sl-button variant="primary" size="small" onClick={() => setOpen(true)}>
        <FormattedMessage id={"app.maps.sharing." + shown} />
        <sl-icon name={shown === "private" ? "lock" : "link"} slot="prefix"></sl-icon>
      </sl-button>
      {/* Outside of the header, so it shows over the map */}
      { createPortal(
        <ShareDialog open={open} setOpen={setOpen} mapData={mapData} sharing={shown} onSharing={setShown} />,
        document.body,
      )}
    </>
  );
}

export default ShareButton;
