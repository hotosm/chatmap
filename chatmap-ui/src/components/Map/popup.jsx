import {useEffect, useRef} from "react";
import { EDIT_PLACES, OWN, REVIEW } from "../../permissions.js";
import {IntlProvider} from "react-intl";
import {createRoot} from "react-dom/client";

import {Popup as PopupGL} from "maplibre-gl";
import Tagger from '../Tagger';
import Message from '../Message';
import { PlaceTitle, PointTags } from '../Tags';
import { mediaType } from '../Media';
import {useIntl} from 'react-intl';
import {useLanguage} from "../../context/LanguageContext";
import {dirOf} from "../../lang";

// It manages popups, creating  maplibregl.Popup objects when necessary.
const PopupGLWrapper = ({
                            latitude,
                            longitude,
                            children,
                            closeOnMove,
                            closeButton,
                            closeOnClick,
                            popupRef,
                        }) => {

    const containerRef = useRef(document.createElement("div"));
    const rootRef = useRef(null); // Store the React root instance

    useEffect(() => {
        if (!popupRef.current) {
            popupRef.current = new PopupGL({
                closeOnClick: false,
                closeOnMove,
                closeButton,
                className: "popup",
                maxWidth: '300px',
                anchor: 'left',
            });
        }
        popupRef.current.setLngLat([longitude, latitude]);
        if (!rootRef.current) {
            rootRef.current = createRoot(containerRef.current);
        }
        rootRef.current.render(children);
        popupRef.current.setDOMContent(containerRef.current);
    }, [
        latitude,
        longitude,
        children,
        closeOnClick,
        closeOnMove,
        closeButton,
        popupRef,
    ]);

    return null;
}

export default function Popup({
                                  feature,
                                  features,
                                  popupRef,
                                  dataFiles,
                                  onAddTag,
                                  onRemoveTag,
                                  onRemoveMessage,
                                  allTags,
                                  pointTags,
                                  onChange,
                                  can = () => false,
                              }) {
    const intl = useIntl();
    const {lang, messages} = useLanguage();

    const getMsgType = (message) => {
        // The media of the API v2 goes before the one of the API v1
        if (message.media) {
            return mediaType(message.media.content_type);
        }
        if (message.file) {
            if (message.file.endsWith("jpg") || message.file.endsWith("jpeg")) {
                return "image";
            } else if (message.file.endsWith("mp4")) {
                return "video";
            } else if (
                message.file.endsWith("ogg") ||
                message.file.endsWith("opus") ||
                message.file.endsWith("mp3") ||
                message.file.endsWith("m4a") ||
                message.file.endsWith("wav")
            ) {
                return "audio";
            }
        } else {
            return "text";
        }
    }
    const msgType = getMsgType(feature.properties);
    // On the dashboard the name of a place goes as its title; elsewhere, as its text
    const shown = pointTags ? feature.properties :
        { ...feature.properties, message: feature.properties.message || feature.properties.name || "" };
    const survey = feature.properties.survey || [];

    return (
        <PopupGLWrapper
            longitude={feature.geometry.coordinates[0]}
            latitude={feature.geometry.coordinates[1]}
            popupRef={popupRef}
            closeOnMove={false}
            closeButton={true}
        >
            <IntlProvider defaultLocale="en" locale={lang} messages={messages}>
                {/* The map is left to right, what the popup says goes in the direction of the language */}
                <div dir={dirOf(lang)} className={`activePopupFeatureContent ${pointTags ? "activePopupFeatureContent--tags" : ""}`}>
                    {pointTags && !feature.properties.removed &&
                        <PlaceTitle
                            key={`title-${feature.properties.id}`}
                            properties={feature.properties}
                            features={features}
                            canEdit={can(OWN)}
                            namePoint={pointTags.namePoint}
                            onNamed={properties => onChange({...feature, properties})}
                        />
                    }
                    <Message
                        coordinates={feature.geometry.coordinates}
                        message={shown}
                        dataFiles={dataFiles}
                        msgType={msgType}
                        onRemove={tag => onRemoveMessage(feature)}
                        showMessageOptions={can(EDIT_PLACES)}
                    />
                    {/* When the map has keys, their values and the free tags go in one row */}
                    {pointTags && !feature.properties.removed &&
                        <PointTags
                            key={`tags-${feature.properties.id}`}
                            {...pointTags}
                            properties={feature.properties}
                            allTags={allTags}
                            onChange={properties => onChange({...feature, properties})}
                            onAddTag={tag => onAddTag(tag, feature)}
                            onRemoveTag={tag => onRemoveTag(tag, feature)}
                            showEditOptions={can(REVIEW)}
                        />
                    }
                    {survey.length > 0 &&
                        <dl className="surveyAnswers">
                            {survey.map((entry, index) => (
                                <div className="surveyAnswer" key={index}>
                                    <dt>{entry.question}</dt>
                                    <dd>{entry.answer}</dd>
                                </div>
                            ))}
                        </dl>
                    }
                    {!feature.properties.removed && !pointTags ?
                        <Tagger
                            placeholder={
                                intl.formatMessage({
                                    id: "app.yourTagHere",
                                    defaultMessage: "Your tag here"
                                })
                            }
                            msgType={msgType}
                            allTags={allTags}
                            tags={(feature.properties.tags || "").split(",").filter(x => x)}
                            onAddTag={tag => onAddTag(tag, feature)}
                            onRemoveTag={tag => onRemoveTag(tag, feature)}
                            showEditOptions={can(EDIT_PLACES)}
                        /> : ""}
                </div>
            </IntlProvider>
        </PopupGLWrapper>
    )
};
