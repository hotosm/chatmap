import { FormattedMessage, FormattedRelativeTime } from "react-intl";
import { sharedRole } from '../../permissions.js';
import { useEffect, useState, useCallback } from "react";
import { useNavigate, useSearchParams, NavLink } from "react-router";

import SlButton from "@shoelace-style/shoelace/dist/react/button/index.js";
import SlIcon from "@shoelace-style/shoelace/dist/react/icon/index.js";
import SlBadge from "@shoelace-style/shoelace/dist/react/badge/index.js";

import ConfirmDialog from "../../components/ConfirmDialog/index.jsx";
import InviteQRDialog from "../../components/InviteQRDialog/index.jsx";
import Header from "../header.jsx";
import Footer from "../footer.jsx";
import { useConfigContext } from "../../context/ConfigContext.jsx";
import { useAuth } from '../../context/AuthContext';

import '../../styles/maps.css';

export default function MapList() {
  const navigate = useNavigate();
  const { config } = useConfigContext();
  const { isAuthenticated } = useAuth();
  const [mapList, setMapList] = useState([]);
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [confirmDialogData, setConfirmDialogData] = useState();
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [inviteDialogMap, setInviteDialogMap] = useState();
  const [searchParams] = useSearchParams();
  // The invitation QR shows only with "?contributor-qr=true" in the address (#/maps?contributor-qr=true)
  const showInviteQR = searchParams.get("contributor-qr") === "true";

  useEffect(() => {
    async function fetchData() {
      const url = `${config.API_URL}/map`;
      const response = await fetch(url, {
        method: 'GET',
        credentials: 'include',
      });
      if (!response.ok) {
        navigate("/");
      }
      const json = await response.json();

      setMapList(json);
    }
    fetchData();
  }, []);

  const handleDeleteRequest = useCallback((map) => {
    setConfirmDialogData(map);
    setConfirmDialogOpen(true);
  });

  const handleDelete = useCallback(async (map) => {
    setMapList((list) => {
      return list.map((m) => {
        return {...m, ...{
          loading: map.id === m.id,
        }};
      });
    });

    const url = `${config.API_URL}/map/${map.id}`;
    const response = await fetch(url, {
      method: "DELETE",
      credentials: "include",
    });

    if (response.ok) {
      setMapList((list) => {
        return list.filter((m) => m.id !== map.id);
      });
    }
  }, []);

  return (
    <>
      <div className="app">
        <Header pageTitle={isAuthenticated ? "My Maps" : "Maps"} />

        <div className="mapscontent">
          <div className="mapscontent__header">
            <div className="mapscontent__header-left">
              <h1>
                {isAuthenticated ? <FormattedMessage id="app.navigation.mymaps" defaultMessage="My maps" /> :
                <FormattedMessage id="app.navigation.maps" defaultMessage="Maps" /> }
              </h1>
              <br />
              <h2><FormattedMessage id="app.maps.subtitle" defaultMessage="Create maps from chat conversations" /></h2>
            </div>
            <div className="mapscontent__header-right">
              <SlButton variant="primary" href="#/">
                <FormattedMessage id="app.maps.new" defaultMessage="Create new map" />
              </SlButton>

              { config.ENABLE_LIVE && <>
                <SlButton className="header__live-button" href="#linked" variant="default" outline>
                  <SlBadge pill variant="danger">Beta</SlBadge>
                  <FormattedMessage id="app.navigation.live" defaultMessage="Live" />
                </SlButton>
              </>}
            </div>
          </div>

          <div className="mapscontent__body">
            <table cellSpacing="0">
              <thead>
                <tr>
                  <th>
                    <FormattedMessage id="app.maps.table.name" defaultMessage="Name" />
                  </th>
                  <th>
                    <FormattedMessage id="app.maps.table.permission" defaultMessage="Who can see" />
                  </th>
                  {/* <th>
                    <FormattedMessage id="app.maps.table.updated" defaultMessage="Updated" />
                  </th> */}
                  { isAuthenticated ?
                  <th>
                    <FormattedMessage id="app.maps.table.actions" defaultMessage="Actions" />
                  </th> : ""}
                </tr>
              </thead>

              <tbody>
                { mapList.map((map) => (<tr key={map.id}>
                  <td>
                    <div className="mapitem">
                      <div className="mapitem__icon">
                        <SlIcon name="file-earmark-fill" />
                      </div>
                      <NavLink to={"/map/" + map.id} className="mapitem__name">
                        <strong>{ map.name } {map.is_live ? <span className="mapitem__live_label">(live)</span> : ""}</strong>
                        <small>
                          <FormattedMessage
                            id="app.maps.point_count"
                            defaultMessage="{count} points"
                            values={{count: map.count }}
                          />
                        </small>
                      </NavLink>
                    </div>
                  </td>
                  <td>
                    {/* A map of someone else: who can see it is theirs to say; it says the role of the person */}
                    { sharedRole(map) ? <>
                      <strong>
                        <FormattedMessage id="app.maps.sharedWithYou" defaultMessage="Shared with you" />
                      </strong> · <FormattedMessage id={"app.roles." + sharedRole(map)} />
                    </> : <>
                      <strong>
                        <FormattedMessage id={"app.maps.sharing." + map.sharing} />
                      </strong> {map.sharing === 'private' && '('}
                      {map.sharing === 'private' && <FormattedMessage id={"app.maps.sharing_explain.private"} />}
                      {map.sharing === 'private' && ')'}
                    </> }
                  </td>
                  {/* <td>
                    <strong>
                      <FormattedRelativeTime value={
                        ((new Date(map.updated_at)).getTime() - (new Date()).getTime()) / 1000
                      } unit="second" updateIntervalInSeconds={1} />
                    </strong>
                  </td> */}
                  { isAuthenticated ? <>
                  <td className="mapscontent__actions">
                    {/* Only its owner removes a map */}
                    { !sharedRole(map) &&
                    <SlButton outline loading={!!map.loading} onClick={() => handleDeleteRequest(map)}>
                      <SlIcon name="trash" slot="prefix" />
                    </SlButton>
                    }
                    {/* Inviting people of the app is managing the people of the map: its owner and its admins */}
                    { showInviteQR && [null, "admin"].includes(sharedRole(map)) &&
                    <SlButton
                      outline
                      onClick={() => {
                        setInviteDialogMap(map);
                        setInviteDialogOpen(true);
                      }}
                    >
                      <SlIcon name="qr-code-scan" slot="prefix" />
                    </SlButton>
                    }
                    {/* The bot answers from the phone of the owner: only they set it up */}
                    { !sharedRole(map) &&
                    <SlButton outline className={map.bot_active ? "" : "dashed"} onClick={() => navigate("/bot-setup/" + map.id)}>
                      <SlIcon name="robot" slot="prefix" />
                      <SlBadge slot="prefix" pill variant="danger">Beta</SlBadge>
                    </SlButton>
                    }
                    { map.sharing === 'public' &&
                    <SlButton
                      outline
                      target="_blank"
                      href={`https://umap.hotosm.org/en/map/?templateUrl=https://umap.hotosm.org/map/2685/download&dataUrl=${config.API_URL}/export/umap/${map.id}`}
                    >
                      <SlIcon name="umap" slot="prefix" />
                    </SlButton>
                    }
                  </td>
                  </> : ""}
                </tr>)) }
              </tbody>
            </table>
          </div>
        </div>

        <Footer />
      </div>

      <ConfirmDialog
        open={confirmDialogOpen}
        setOpen={setConfirmDialogOpen}
        onConfirm={handleDelete}
        data={confirmDialogData}
        title={{id: "app.maps.confirmDelete.title", defaultMessage: "Delete this map?"}}
      >
        { confirmDialogData?.name }
      </ConfirmDialog>

      <InviteQRDialog
        open={inviteDialogOpen}
        setOpen={setInviteDialogOpen}
        map={inviteDialogMap}
      />
    </>
  );
};
