import { lazy, useState, useEffect } from 'react';
import { can } from '../../permissions.js';
import { FormattedMessage, useIntl } from 'react-intl';
import { useNavigate } from "react-router";

import useAPI from '../../components/ChatMap/useApi.js'
import Header from '../header.jsx';
import { useMapDataContext } from '../../context/MapDataContext.jsx';
import QRCode from '../../components/QRCode';
import { useInterval } from '../../hooks/useInterval.js';
import Settings from '../../components/Settings';
import ShareButton from '../../components/ShareButton';
import ConfirmDialog from "../../components/ConfirmDialog/index.jsx";

const Map = lazy(() => import('../../components/Map'));

function App() {

  const intl = useIntl();

  const [showSettings, setShowSettings] = useState(false);
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [confirmDialogData, setConfirmDialogData] = useState();
  const navigate = useNavigate();

  // Get data from API
  const {
    mapData,
    QRImgSrc,
    status,
    isLoading,
    error,
    fetchMapData,
    unlinkDevice,
    fetchQRCode,
    fetchStatus
  } = useAPI();

  // If connected, fetch map data once
  useEffect(() => {
    status === "connected" && fetchMapData();
  }, [status]);

  // If connected, keep fetching map data every 10 sec
  useInterval(() => { status === "connected" && fetchMapData() }, 10000);

  // If not connected, fetch status every 1 sec
  useInterval(() => fetchStatus(), status !== "connected" ? 1000 : null);

  // If session not found or waiting for connection
  // but no QR code available, fetch a QR code
  useEffect(() => {
    if (
      (status === "not_found") ||
      (status === "waiting" && !QRImgSrc)
     ) {
      fetchQRCode();
    }
  }, [status, QRImgSrc]);

  // Map Data Context: Manages map data
  const { data, mapDataDispatch } = useMapDataContext();

  // Updates map data context with new map data
  useEffect(() => {
    mapDataDispatch({
      type: 'set',
      payload: mapData,
    });
    if (mapData.id && mapData.sharing === "public") {
      history.replaceState(null, '', `/#map/${mapData.id}`);
    }
  }, [mapData]);

  // There's data for the map!
  const dataAvailable = data && data.features && data.features.length > 0;

  const handleSettingsClick = () => {
    setShowSettings(!showSettings);
  }

  const handleSettingsCloseClick = () => {
    setShowSettings(false);
  }

  async function handleUnlinkDevice(data) {
    await unlinkDevice();
    await fetchStatus();
  }

  return (
    <div className="app">

        <Header
          pageTitle="Live Map"
          handleSettingsClick={handleSettingsClick}
          showLogoutIcon={true}
          subtitle={
            intl.formatMessage({
              id: "app.linked.subtitle",
              defaultMessage: "Live updated maps with linked devices"
            })
          }
          legend={
            intl.formatMessage({
              id: "app.linked.legend",
              defaultMessage: "Only WhatsApp is supported for now, more apps coming soon!"
            })
          }
        >
          { dataAvailable && <>
            <ShareButton
              sharing={data.sharing}
              mapData={mapData}
            />
          </>}

          { status === "connected" && mapData.owner &&
          <sl-dropdown>
            <sl-button size="large" variant="text" slot="trigger">
              <sl-icon name="three-dots-vertical" slot="prefix" />
            </sl-button>
            <div className="map__options">
                <h3>Live</h3>
                <p>
                  <FormattedMessage id="app.map.linkedMap" defaultMessage="This map is linked to a device" />.
                </p>
                <sl-button variant="danger" onClick={() => { setConfirmDialogData("unlink-device"); setConfirmDialogOpen(true);} }>
                    <sl-icon name="dash-circle-fill" slot="prefix" />
                    <FormattedMessage id="app.map.unlinkDevice" defaultMessage="Unlink device" />
                </sl-button>
            </div>
          </sl-dropdown>
          }

        </Header>

        {/* Loading message */}
        <div className={`loading ${
          (isLoading && !QRImgSrc) ? 'loading-show' : 'loading-hide'}`}>
          <sl-badge className="loadingBadge" variant="neutral" pill>Loading ...</sl-badge>
        </div>

        {/* Error alerts */}
        <sl-alert open={error ? true : false} variant="primary" duration="3000" closable>
            <sl-icon slot="icon" name="info-circle"></sl-icon>
            <strong>Something went wrong</strong><br />
            {error}
        </sl-alert>

        {/* No connected an QR code, show it */}
        { status !== "connected" && QRImgSrc &&
            <QRCode
              img={QRImgSrc}
            />
        }

        {/* There's data, show the map! */}
        { dataAvailable &&
          <Map
            className="mapFull"
          />
        }

        {/* No data, show an empty map */}
        { !dataAvailable &&
        <>
          {status === "connected" && mapData.owner &&
            <div className="mapMessage">
              <h2>
                <FormattedMessage
                    id = "app.linked.linkedSuccessfully"
                    defaultMessage="Your device was linked successfully"
                />
              </h2>
              <h3>
                <FormattedMessage
                    id = "app.linked.linkedSuccessfullyMessage"
                    defaultMessage="Now you can receive shared locations plus chat messages and start mapping!"
                />
              </h3>
              <div className="mapSteps">
                  <sl-icon size="large" name="chat-heart"></sl-icon>
                  <span>+</span>
                  <sl-icon size="large" name="chat-square-text"></sl-icon>
                  <span>=</span>
                  <sl-icon size="large" name="pin-map"></sl-icon>
              </div>
            </div>
          }
          <div className="mapDisabled">
            <Map
              className="mapFull"
              center={[1,1]}
              zoom={1}
              can={(action) => can(mapData, action)}
            />
          </div>

        </>
        }

        {/* Settings window */}
        { showSettings &&
          <Settings
            handleCloseClick={handleSettingsCloseClick}
          />
        }

      <ConfirmDialog
        open={confirmDialogOpen}
        setOpen={setConfirmDialogOpen}
        onConfirm={() => handleUnlinkDevice(confirmDialogData)}
        data={confirmDialogData}
        title={{id: "app.maps.areYouSure", defaultMessage: "Are you sure?"}}
      >
        { confirmDialogData === "unlink-device" &&
        <FormattedMessage id="app.maps.unlinkActionInformation" defaultMessage="You will stop receiving data from the linked device." />
        }
        { confirmDialogData === "unlink-map" &&
        <FormattedMessage id="app.maps.unlinkMapInformation" defaultMessage="This map will stop receiving data from the linked device." />
        }
      </ConfirmDialog>

    </div>
  );
}

export default App;
