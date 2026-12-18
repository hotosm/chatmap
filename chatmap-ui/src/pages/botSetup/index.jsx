import {useNavigate, useParams} from "react-router";
import {useCallback, useEffect, useMemo, useState} from "react";
import Header from "../header.jsx";
import Footer from "../footer.jsx";
import {FormattedMessage, useIntl} from "react-intl";

import SlSwitch from "@shoelace-style/shoelace/dist/react/switch/index.js";
import SlInput from "@shoelace-style/shoelace/dist/react/input/index.js";
import SlButton from "@shoelace-style/shoelace/dist/react/button/index.js";
import SlIcon from "@shoelace-style/shoelace/dist/react/icon/index.js";
import SlSelect from "@shoelace-style/shoelace/dist/react/select/index.js";
import SlOption from "@shoelace-style/shoelace/dist/react/option/index.js";
import SlBadge from "@shoelace-style/shoelace/dist/react/badge/index.js";
import SlCheckbox from "@shoelace-style/shoelace/dist/react/checkbox/index.js";

import useAPI from '../../components/ChatMap/useApi.js';
import EditBotItemDialog from '../../components/EditBotItemDialog/index.jsx';
import MaxAttemptsDialog from '../../components/MaxAttemptsDialog/index.jsx';
import ConfirmDialog from '../../components/ConfirmDialog/index.jsx';
import {
    APP, CHANNELS, END_STEP, FIXED_STEPS, FREE_TEXT_ICON, KEYWORD_STEP, messageOf, NO_QUESTIONS, QUESTION_ICON, WHATSAPP,
    channelLocked, channelsFromSetup, emptyQuestion, isQuestion, maxAttemptsFromSetup, maxAttemptsFromTemplate,
    maxAttemptsHasProblems, messagesFromSetup, messagesFromTemplate,
    messagesToSave, problemsIn, questionsOf, withChannel,
} from '../../utils/botSetup.js';
import '../../styles/botSetup.css';

export default function BotSetup() {
    const {id} = useParams();
    const navigate = useNavigate();
    const intl = useIntl();
    const {fetchBotSetup, updateBotSetup, fetchBotTemplates, isLoading, error} = useAPI();

    const [botActive, setBotActive] = useState(false);
    const [channels, setChannels] = useState(() => channelsFromSetup(null));
    // An unlinked map can't have WhatsApp, so its channels are locked
    const [isLive, setIsLive] = useState(true);
    // Starts as the empty form so the steps are on screen from the first paint,
    // even if the request never comes back
    const [messages, setMessages] = useState(() => messagesFromSetup(null));
    const [maxAttempts, setMaxAttempts] = useState(() => maxAttemptsFromSetup(null));
    const [editing, setEditing] = useState(null);
    const [showMaxAttempts, setShowMaxAttempts] = useState(false);
    const [invalid, setInvalid] = useState(false);

    // Other maps of this owner whose bot could be reused as a starting point
    const [templates, setTemplates] = useState([]);
    const [selectedTemplateId, setSelectedTemplateId] = useState(null);
    const [confirmTemplateOpen, setConfirmTemplateOpen] = useState(false);

    useEffect(() => {
        async function fetchData() {
            const setup = await fetchBotSetup(id);
            if (setup) {
                setBotActive(setup.bot_active);
                setChannels(channelsFromSetup(setup));
                setIsLive(setup.is_live);
                setMessages(messagesFromSetup(setup));
                setMaxAttempts(maxAttemptsFromSetup(setup));
            }
            setTemplates((await fetchBotTemplates()).filter((template) => template.id !== id));
        }

        fetchData();
    }, [id]);

    const labels = useMemo(() => ({
        keyword: intl.formatMessage({id: "app.botSetup.keyword", defaultMessage: "Keyword"}),
        start: intl.formatMessage({id: "app.botSetup.startMessage", defaultMessage: "Start message"}),
        media: intl.formatMessage({id: "app.botSetup.media", defaultMessage: "Media"}),
        location: intl.formatMessage({id: "app.botSetup.location", defaultMessage: "Location"}),
        end: intl.formatMessage({id: "app.botSetup.endMessage", defaultMessage: "End message"}),
        single_choice: intl.formatMessage({id: "app.botSetup.singleChoice", defaultMessage: "Single choice"}),
        free_text: intl.formatMessage({id: "app.botSetup.freeText", defaultMessage: "Free text"}),
        [WHATSAPP]: intl.formatMessage({id: "app.botSetup.channelWhatsapp", defaultMessage: "WhatsApp"}),
        [APP]: intl.formatMessage({id: "app.botSetup.channelApp", defaultMessage: "App"}),
    }), [intl]);

    // Marked rows are the ones that block the save; recomputed as the user edits
    // so a fixed row stops being marked without saving again
    const problems = useMemo(() => problemsIn(messages, botActive, channels), [messages, botActive, channels]);
    const maxAttemptsInvalid = useMemo(
        () => maxAttemptsHasProblems(maxAttempts, botActive, channels), [maxAttempts, botActive, channels]
    );
    const missingQuestions = problems.has(NO_QUESTIONS);
    const missingMessages = problems.size > (missingQuestions ? 1 : 0) || maxAttemptsInvalid;

    // The steps and the incorrect answers are only for WhatsApp. Without it they are hidden, not
    // deleted: they stay in the form and are saved with the rest
    const onWhatsapp = channels.includes(WHATSAPP);

    const keywordMessage = messageOf(messages, KEYWORD_STEP.bot_step);
    const keywordMarked = invalid && problems.has(KEYWORD_STEP.bot_step);

    const questions = questionsOf(messages);
    const questionKey = (question) => question.id || `new-question-${questions.indexOf(question)}`;
    const questionDefinition = (botStep) => ({
        bot_step: botStep,
        icon: botStep === "free_text" ? FREE_TEXT_ICON : QUESTION_ICON,
        answers: onWhatsapp,
    });

    const updateMessage = useCallback((target, changes) => {
        setMessages((current) => current.map((message) => (message === target ? {...message, ...changes} : message)));
    }, []);

    function openEditor(message, editingError, label, icon) {
        setEditing({message, editingError, label, icon});
    }

    function addQuestion(botStep) {
        setMessages([...messages, emptyQuestion(questions.length, botStep)]);
    }

    function removeQuestion(question) {
        setMessages(messages.filter((message) => message !== question));
    }

    async function applyTemplate(templateId) {
        const setup = await fetchBotSetup(templateId);
        if (setup) {
            setMessages(messagesFromTemplate(setup));
            setMaxAttempts(maxAttemptsFromTemplate(setup));
        }
    }

    async function handleSave() {
        if (problems.size > 0 || maxAttemptsInvalid) {
            setInvalid(true);
            // That section is behind a button, so marking it is useless while it is
            // collapsed
            if (maxAttemptsInvalid) setShowMaxAttempts(true);
            return;
        }
        setInvalid(false);

        const saved = await updateBotSetup(id, {
            bot_active: botActive,
            channels,
            keyword: (keywordMessage?.prompt || "").trim() || null,
            messages: messagesToSave(messages),
            max_attempts_messages: maxAttempts,
        });
        if (saved) {
            navigate("/maps");
        }
    }

    function renderRow(message, definition, label) {
        const rowKey = isQuestion(message.bot_step) ? questionKey(message) : message.bot_step;
        const marked = invalid && problems.has(rowKey);

        return (
            <div className="botSetup__row" key={rowKey}>
                <div className={`botSetup__item ${marked ? "botSetup__item--invalid" : ""}`}>
                    <SlIcon name={definition.icon}/>
                    <span className={message.prompt ? "" : "botSetup__item-empty"}>
            {message.prompt || label}
          </span>
                    <div className="botSetup__item-actions">
                        {isQuestion(message.bot_step) &&
                            <button
                                type="button"
                                className="botSetup__icon-button"
                                title={intl.formatMessage({
                                    id: "app.botSetup.removeQuestion",
                                    defaultMessage: "Remove question"
                                })}
                                onClick={() => removeQuestion(message)}
                            >
                                <SlIcon name="dash-circle"/>
                            </button>
                        }
                        <button
                            type="button"
                            className="botSetup__icon-button"
                            title={intl.formatMessage({id: "app.botSetup.edit", defaultMessage: "Edit"})}
                            onClick={() => openEditor(message, false, label, definition.icon)}
                        >
                            <SlIcon name="pencil"/>
                        </button>
                    </div>
                </div>

                {definition.answers &&
                    <div className={`botSetup__item botSetup__item--error ${marked ? "botSetup__item--invalid" : ""}`}>
                        <SlIcon name="chat-square-text"/>
                        <span className={message.error_message ? "" : "botSetup__item-empty"}>
            {message.error_message || intl.formatMessage({
                id: "app.botSetup.incorrectAnswer", defaultMessage: "Incorrect answer",
            })}
          </span>
                        <div className="botSetup__item-actions">
                            <button
                                type="button"
                                className="botSetup__icon-button"
                                title={intl.formatMessage({id: "app.botSetup.edit", defaultMessage: "Edit"})}
                                onClick={() => openEditor(message, true, label, definition.icon)}
                            >
                                <SlIcon name="pencil"/>
                            </button>
                        </div>
                    </div>
                }
            </div>
        );
    }

    function rowFor(definition) {
        const message = messages.find((candidate) => candidate.bot_step === definition.bot_step);
        return message ? renderRow(message, definition, labels[definition.bot_step]) : null;
    }

    return (
        <>
            <div className="app">
                <Header pageTitle={"Bot Setup"}/>
                <div className="botSetup">
                    <div className="botSetup__header">
                        <div className="botSetup__header-left">
                            <h1>
                                <SlIcon name="robot"/>
                                <FormattedMessage id="app.botSetup.title" defaultMessage="Bot setup"/>
                                &nbsp;
                                <SlBadge pill variant="danger">Beta</SlBadge>
                            </h1>
                        </div>
                    </div>

                    <div className="botSetup__content">
                        {/* Error alerts */}
                        <sl-alert open={error ? true : false} variant="primary" duration="3000" closable>
                            <sl-icon slot="icon" name="info-circle"></sl-icon>
                            <strong>Something went wrong</strong><br/>
                            {error}
                        </sl-alert>

                        {invalid && missingMessages &&
                            <div className="error error-box">
                                <FormattedMessage
                                    id="app.botSetup.incompleteError"
                                    defaultMessage="Fill in the highlighted messages before saving."
                                />
                            </div>
                        }

                        {invalid && missingQuestions &&
                            <div className="error error-box">
                                <FormattedMessage
                                    id="app.botSetup.noQuestionsError"
                                    defaultMessage="Add at least one question to turn on the bot in the app."
                                />
                            </div>
                        }

                        <SlSwitch
                            size="small"
                            checked={botActive}
                            disabled={isLoading}
                            onSlChange={(event) => setBotActive(event.target.checked)}
                        >
                            <FormattedMessage
                                id="app.botSetup.enable"
                                defaultMessage="Enable the bot for this map"
                            />
                        </SlSwitch>

                        <div className="botSetup__channels">
                            <span>
                                <FormattedMessage id="app.botSetup.channels" defaultMessage="Channels"/>
                            </span>
                            {CHANNELS.map((channel) => (
                                <SlCheckbox
                                    key={channel}
                                    size="small"
                                    checked={channels.includes(channel)}
                                    disabled={isLoading || channelLocked(channels, channel, isLive)}
                                    onSlChange={(event) => setChannels(
                                        withChannel(channels, channel, event.target.checked)
                                    )}
                                >
                                    {labels[channel]}
                                </SlCheckbox>
                            ))}
                            {!isLive &&
                                <span className="botSetup__channels-note">
                                    <FormattedMessage
                                        id="app.botSetup.notLinked"
                                        defaultMessage="This map isn't linked to WhatsApp."
                                    />
                                </span>
                            }
                        </div>

                        {onWhatsapp &&
                            <div className="botSetup__keyword">
                                <SlInput
                                    className={keywordMarked ? "botSetup__keyword-input--invalid" : ""}
                                    label={labels.keyword}
                                    value={keywordMessage?.prompt || ""}
                                    placeholder={labels.keyword}
                                    onSlInput={(event) => keywordMessage
                                        && updateMessage(keywordMessage, {prompt: event.target.value})}
                                />
                            </div>
                        }

                        {templates.length > 0 &&
                            <div className="botSetup__template">
                                <SlSelect
                                    size="small"
                                    placeholder={intl.formatMessage({
                                        id: "app.botSetup.selectTemplatePlaceholder",
                                        defaultMessage: "Copy from another map",
                                    })}
                                    value={selectedTemplateId || ""}
                                    onSlChange={(event) => setSelectedTemplateId(event.target.value || null)}
                                >
                                    {templates.map((template) => (
                                        <SlOption key={template.id} value={template.id}>{template.name}</SlOption>
                                    ))}
                                </SlSelect>
                                <SlButton
                                    variant="default"
                                    outline
                                    disabled={!selectedTemplateId}
                                    onClick={() => setConfirmTemplateOpen(true)}
                                >
                                    <FormattedMessage id="app.botSetup.useTemplate" defaultMessage="Use as template"/>
                                </SlButton>
                            </div>
                        }

                        <div className="botSetup__items">
                            {onWhatsapp && FIXED_STEPS.map(rowFor)}

                            <span className="botSetup__asked-on">
                                <FormattedMessage
                                    id="app.botSetup.askedOn"
                                    defaultMessage="Questions asked on: {channels}"
                                    values={{channels: channels.map((channel) => labels[channel]).join(", ")}}
                                />
                            </span>

                            {questions.map((question) => renderRow(
                                question, questionDefinition(question.bot_step), labels[question.bot_step]
                            ))}

                            <button
                                type="button"
                                className={`botSetup__item botSetup__item--add ${invalid && missingQuestions ? "botSetup__item--invalid" : ""}`}
                                onClick={() => addQuestion("single_choice")}
                            >
                                <SlIcon name={QUESTION_ICON}/>
                                <span className="botSetup__item-empty">{labels.single_choice}</span>
                                <div className="botSetup__item-actions">
                                    <SlIcon name="plus-circle"/>
                                </div>
                            </button>

                            <button
                                type="button"
                                className={`botSetup__item botSetup__item--add ${invalid && missingQuestions ? "botSetup__item--invalid" : ""}`}
                                onClick={() => addQuestion("free_text")}
                            >
                                <SlIcon name={FREE_TEXT_ICON}/>
                                <span className="botSetup__item-empty">{labels.free_text}</span>
                                <div className="botSetup__item-actions">
                                    <SlIcon name="plus-circle"/>
                                </div>
                            </button>

                            {onWhatsapp && rowFor(END_STEP)}
                        </div>

                        {onWhatsapp &&
                            <button
                                type="button"
                                className={`botSetup__item ${invalid && maxAttemptsInvalid ? "botSetup__item--invalid" : ""}`}
                                onClick={() => setShowMaxAttempts(true)}
                            >
                                <SlIcon name="arrow-clockwise"/>
                                <span>
                <FormattedMessage
                    id="app.botSetup.maxAttemptsMessages"
                    defaultMessage="Cancel or restart messages"
                />
              </span>
                            </button>
                        }
                    </div>

                    <div className="botSetup__divider"></div>

                    <div className="botSetup__form_buttons">
                        <SlButton variant="default" outline onClick={() => navigate("/maps")}>
                            <FormattedMessage id="app.botSetup.cancel" defaultMessage="Cancel"/>
                        </SlButton>
                        <SlButton variant="primary" loading={isLoading} onClick={handleSave}>
                            <FormattedMessage id="app.botSetup.save" defaultMessage="Save changes"/>
                        </SlButton>
                    </div>
                </div>

                <Footer/>
            </div>

            <EditBotItemDialog
                open={editing !== null}
                setOpen={(open) => !open && setEditing(null)}
                message={editing?.message}
                editingError={editing?.editingError}
                label={editing?.label}
                icon={editing?.icon}
                onSave={(changes) => updateMessage(editing.message, changes)}
            />

            <MaxAttemptsDialog
                open={showMaxAttempts}
                setOpen={setShowMaxAttempts}
                maxAttempts={maxAttempts}
                onSave={(changes) => setMaxAttempts({...maxAttempts, ...changes})}
            />

            <ConfirmDialog
                open={confirmTemplateOpen}
                setOpen={setConfirmTemplateOpen}
                onConfirm={applyTemplate}
                data={selectedTemplateId}
                title={{
                    id: "app.botSetup.templateConfirmTitle",
                    defaultMessage: "Replace this form with that map's bot?",
                }}
            >
                <FormattedMessage
                    id="app.botSetup.templateConfirmText"
                    defaultMessage="This replaces every message below with {name}'s configuration."
                    values={{name: templates.find((template) => template.id === selectedTemplateId)?.name}}
                />
            </ConfirmDialog>
        </>
    )
}
