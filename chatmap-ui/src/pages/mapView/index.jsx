import { useEffect, useMemo, useState } from "react";
import { useParams } from 'react-router';
import { FormattedMessage } from "react-intl";

import SlButton from "@shoelace-style/shoelace/dist/react/button/index.js";
import SlIcon from "@shoelace-style/shoelace/dist/react/icon/index.js";

import { useInterval } from '../../hooks/useInterval.js';
import Header from "../header.jsx";
import { useMapDataContext } from "../../context/MapDataContext.jsx";
import { useAuth } from '../../context/AuthContext';
import Map from "../../components/Map";
import useAPI from '../../components/ChatMap/useApi.js'
import TagsOptions from "../../components/TagsOptions/index.jsx";
import ShareButton from '../../components/ShareButton';
import FileUpload from "../../components/FileUpload/index.jsx";
import useFileManager from "../../components/FileUpload/useFileManager.js";
import SettingsDialog from "../../components/SettingsDialog/index.jsx";
import useContentMerger from "../../components/ChatMap/useContentMerger.js";
import UpdateButton from "../../components/UpdateButton/index.jsx";
import EditMapDialog from '../../components/EditMapDialog/index.jsx';
import { MapTagsOptions } from '../../components/Tags';
import { MessagesLink, PointMessages, RulesLink, groupMessagesOn, messagesOn, pointPanelCover } from '../../components/Messages';
import { MANAGE_PEOPLE, OWN, SEE, can } from '../../permissions.js';
import TabBar from '../../components/TabBar';
import { usesKeys } from '../../components/Tags';
import InfoMapDialog from '../../components/InfoMapDialog/index.jsx';
import Progress from "../../components/Progress/index.jsx";
import ConfirmDialog from "../../components/ConfirmDialog/index.jsx";
import DownloadButton from '../../components/DownloadButton';
import { useConfigContext } from "../../context/ConfigContext.jsx"
import MapUnavailable from "../../components/MapUnavailable";
import { PlacesButton, PlacesPanel } from "../../components/Places";

function MapView() {
  const { config } = useConfigContext();
  const [editMapDialogOpen, setEditMapDialogOpen] = useState(false);
  const [infoMapDialogOpen, setInfoMapDialogOpen] = useState(false);
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [confirmDialogData, setConfirmDialogData] = useState();
  const { isAuthenticated } = useAuth();

  const {
    fetchMapData,
    mapData,
    mapUnavailable,
    unlinkMap,
    unlinkDevice
  } = useAPI();


    const {
    updateMapShare,
    mapShare,
  } = useAPI();

  // File management stuff
  const [
    handleFiles, handleDataFile, resetFileManager, dataFiles, files,
  ] = useFileManager();
  const { data, tags, mapDataDispatch } = useMapDataContext();
  const [withPhotos, setWithPhotos] = useState(true);
  const [withVideos, setWithVideos] = useState(true);
  const [withAudios, setWithAudios] = useState(true);
  const [withText, setWithText] = useState(false);
  const [settingsDialogOpen, setSettingsDialogOpen] = useState();
  const newMapData = useContentMerger({
    files, withPhotos, withVideos, withAudios, withText,
  });
  const [uploaded, setUploaded] = useState(0);
  const [beingSaved, setBeingSaved] = useState(false);

  const [mapName, setMapName] = useState(null);
  // The point whose popup is open: its linked messages show at the side, and the map keeps it out from under them
  const [point, setPoint] = useState(null);
  const pointPanelShown = Boolean(point) && groupMessagesOn(config) && messagesOn(mapData, usesKeys(data));
  const [placesOpen, setPlacesOpen] = useState(false);
  const [chosen, setChosen] = useState(null);
  const placesShown = placesOpen && usesKeys(data) && !pointPanelShown;
  const panelCover = useMemo(() => pointPanelCover(pointPanelShown || placesShown), [pointPanelShown, placesShown]);
  const [mapDescription, setMapDescription] = useState(null);

  const { id } = useParams();

  // If connected, fetch map data every 1 min
  useInterval(() => { id && mapData && mapData.is_live && fetchMapData(id) }, 60000);

  // Updates map data context with new map data
  useEffect(() => {
   fetchMapData(id)
  }, [id]);

  const selectTagHandler = tag => {
    mapDataDispatch({
      type: 'set_filter_tag',
      payload: {tag: tag},
    });
  }

  // Updates map data context with new map data
  useEffect(() => {
    mapDataDispatch({
      type: 'set',
      payload: mapData,
    });
    if (mapData.id) {
      // Its parameters stay, like ?dashboard
      const query = window.location.hash.split("?")[1];
      history.replaceState(null, '', `/#map/${mapData.id}${query ? `?${query}` : ""}`);
    }
  }, [mapData]);

  useEffect(() => {
    if (newMapData.features.length > 0) {
      setSettingsDialogOpen(true);
    }

    const alreadyExists = {};

    for (let feature of data.features) {
      if (!feature._temporary) {
        alreadyExists[feature.geometry.coordinates.join(':')] = true;
      }
    }

    mapDataDispatch({
      type: 'add_tmp_features',
      payload: {
        ...newMapData,
        features: newMapData.features.filter((f) => {
          return !alreadyExists[f.geometry.coordinates.join(':')];
        }),
      },
    });
  }, [newMapData]);

  function handleDiscard() {
    mapDataDispatch({
      type: 'add_tmp_features',
      payload: {
        ...newMapData,
        features: [],
      },
    });
    setSettingsDialogOpen(false);
  }

  function handleFinishUpdate() {
    resetFileManager();
    fetchMapData(id);
  }

  async function handleUnlinkDevice(data) {
    if (data === "unlink-map") {
      await unlinkMap(id);
      fetchMapData(id)
    } else if (data === "unlink-device") {
      await unlinkDevice();
      await unlinkMap(id);
      fetchMapData(id)
    }
  }

  // There's data for the map!
  const dataAvailable = data && data.features && data.features.length > 0;
  const hasNewData = data && data.features.filter((f) => f._temporary).length > 0;

  // Private, not there, or not for this account: say so, instead of an empty page
  if (mapUnavailable) {
    return (
      <div className="app">
        {/* To log in, the button in the middle: one, not two */}
        <Header noAuth={mapUnavailable === "login"} />
        <MapUnavailable reason={mapUnavailable} />
      </div>
    );
  }

  return (
    <>
      <div className={`app map-view ${!isAuthenticated ? "no-auth" : ""}`}>
        <Header
          title={`${mapName || mapData.name} ${mapData.is_live ? "(live)" : ""} `}
          pageTitle={mapName || mapData.name}
          onTitleClick={() => isAuthenticated ? setEditMapDialogOpen(true) : setInfoMapDialogOpen(true)}
        >
          {Object.keys(tags).length > 0 &&
            <TagsOptions
              onSelectTag={selectTagHandler}
              tags={tags}
              selectedTag={data.filterTag}
              keys={data.keys}
              features={data.features}
            />
          }
          <MessagesLink mapData={mapData} data={data} />
          <PlacesButton data={data} open={placesOpen} onToggle={() => setPlacesOpen((open) => !open)} />
          { dataAvailable && (can(mapData, OWN) || can(mapData, MANAGE_PEOPLE)) && <>
            <ShareButton
              sharing={data.sharing}
              mapData={mapData}
            />
          </>}

            {/* Update map with new data */}
            { hasNewData && newMapData.features.length > 0 && <>
              <UpdateButton
                mapData={mapData}
                data={data}
                dataFiles={dataFiles}
                onUpdate={handleFinishUpdate}
                setUploaded={setUploaded}
                loading={beingSaved}
                setLoading={setBeingSaved}
              />
            </> }

              <sl-dropdown>
                <SlButton size="large" variant="text" slot="trigger">
                  <SlIcon name="three-dots-vertical" slot="prefix" />
                </SlButton>
                <div className="map__options">

                    <div className="map__options_data">
                    <h3>Data</h3>

                    { dataAvailable && can(mapData, OWN) && !mapData.is_live && <>
                      {/* Add new data to the map */}
                      { !hasNewData &&
                      <FileUpload
                        onDataFileLoad={handleDataFile}
                        onFilesLoad={handleFiles}
                      >
                        <SlButton size="small" className="map__options_button">
                          <SlIcon name="file-earmark-plus-fill" slot="prefix" />
                          <FormattedMessage id="app.map.addNew" defaultMessage="Add" />
                        </SlButton>
                      </FileUpload> }
                    </>}

                    {/* Data access */}
                    { can(mapData, SEE) && <>
                      <DownloadButton
                        disabled={hasNewData && newMapData.features.length > 0}
                        url={`${config.API_URL}/export/${mapData.id}`}
                        className="map__options_button"
                        format="GeoJSON"
                      />
                      <DownloadButton
                        disabled={hasNewData && newMapData.features.length > 0}
                        url={`${config.API_URL}/export/csv/${mapData.id}`}
                        className="map__options_button"
                        format="CSV"
                      />
                      </>
                    }
                    <SlButton
                      target="_blank"
                      href={`${config.API_URL}/map/${mapData.id}`}
                      className="map__options_button"
                      size="small"
                    >
                      API link
                    </SlButton>

                    </div>

                    <MapTagsOptions
                      mapData={mapData}
                      data={data}
                      onChange={(keys) => mapDataDispatch({type: 'set', payload: {
                        // The map is colored again by the key its owner chose
                        keys, colorKey: undefined,
                      }})}
                    />

                    <RulesLink mapData={mapData} data={data} />

                    {/* Live options */}
                    { mapData.is_live && can(mapData, OWN) && <>
                      <div className="map__options_live">
                        <h3>Live</h3>
                        <p>
                          <FormattedMessage id="app.map.linkedMap" defaultMessage="This map is linked to a device" />.
                        </p>
                        <SlButton className="map__options_button" size="small" variant="danger" onClick={() => { setConfirmDialogData("unlink-device"); setConfirmDialogOpen(true);} }>
                            <SlIcon name="dash-circle-fill" slot="prefix" />
                            <FormattedMessage id="app.map.unlinkDevice" defaultMessage="Unlink device" />
                        </SlButton>
                        <p><FormattedMessage id="app.map.unlinkOption2" defaultMessage="Or, if you want to start a new Live map" />:</p>
                        <SlButton className="map__options_button" size="small" variant="default" onClick={() => { setConfirmDialogData("unlink-map"); setConfirmDialogOpen(true); }}>
                            <SlIcon name="dash-circle-fill" slot="prefix" />
                            <FormattedMessage id="app.map.unlinkThisMap" defaultMessage="Unlink this map" />
                        </SlButton>
                      </div>
                    </>}
                </div>
              </sl-dropdown>

        </Header>

        {dataAvailable &&
          <>
            <Map
              can={(action) => can(mapData, action)}
              dataFiles={dataFiles}
              onSelect={setPoint}
              cover={panelCover}
              chosen={chosen}
            />
            <PointMessages
              mapData={mapData}
              data={data}
              point={point}
              onChange={() => fetchMapData(id)}
              onClose={() => setPoint(null)}
              onBack={placesOpen ? () => setChosen({ id: null, at: Date.now() }) : undefined}
            />
            { placesShown &&
              <PlacesPanel
                mapData={mapData}
                data={data}
                onChoose={(feature) => setChosen({ id: feature.properties.id, at: Date.now() })}
                onChange={() => fetchMapData(id)}
                onClose={() => setPlacesOpen(false)}
              />
            }
            <EditMapDialog
              mapData={{
                ...mapData,
                name: mapName || mapData.name,
                description: mapDescription || mapData.description
              }}
              open={editMapDialogOpen}
              setOpen={setEditMapDialogOpen}
              onSuccess={(response) => {
                setMapName(response.name);
                setMapDescription(response.description);
              }}
            />
            <InfoMapDialog
              mapData={{
                ...mapData,
                name: mapName || mapData.name,
                description: mapDescription || mapData.description
              }}
              open={infoMapDialogOpen}
              setOpen={setInfoMapDialogOpen}
            />
          </>
        }
        <TabBar mapData={mapData} data={data} places={{ open: placesOpen, onToggle: () => setPlacesOpen((open) => !open) }} />
      </div>

      <SettingsDialog
        open={settingsDialogOpen}
        setOpen={setSettingsDialogOpen}
        numFeatures={newMapData.features.length}
        sources={newMapData._sources}
        onCancel={handleDiscard}
        withPhotos={withPhotos} setWithPhotos={setWithPhotos}
        withVideos={withVideos} setWithVideos={setWithVideos}
        withAudios={withAudios} setWithAudios={setWithAudios}
        withText={withText} setWithText={setWithText}
      ></SettingsDialog>

      <Progress
        open={beingSaved}
        setOpen={setBeingSaved}
        left={uploaded}
        total={Object.keys(dataFiles || {}).length}
      >
        <FormattedMessage id="app.save.uploading" defaultMessage="Uploading media..." />
      </Progress>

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
    </>
  );
}

export default MapView;
