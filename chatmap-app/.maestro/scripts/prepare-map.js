const API = 'http://localhost:8000'
const HANKO_ADMIN = 'http://localhost:8003'
const TEST_OWNER_EMAIL = 'maestro-tests@example.com'

const BOT = {
    bot_active: true,
    channels: ['app'],
    messages: [
        {bot_step: 'start', prompt: "Hi! Let's start mapping."},
        {
            bot_step: 'location',
            prompt: 'Share the location of what you are mapping.',
            error_message: 'That is not a location. Use the location button.',
        },
        {
            bot_step: 'media',
            prompt: 'Now send a photo, a video or an audio, or continue without media.',
            error_message: 'That is not a photo, a video or an audio.',
        },
        {bot_step: 'end', prompt: 'Thanks! Your point was saved.'},
        {
            bot_step: 'single_choice',
            position: 0,
            prompt: 'What are you mapping?',
            error_message: 'Choose 1 or 2.',
            options: ['Nature', 'Building'],
        },
        {bot_step: 'free_text', position: 1, prompt: 'Any comment?', error_message: 'Write a comment.'},
    ],
    max_attempts_messages: {
        max_attempts_quantity: 2,
        notify_message: 'Too many mistakes. What do you want to do?',
        to_restart: 'Restart',
        to_cancel: 'Cancel',
    },
}

function answerOf(response, step) {
    if (!response.ok) {
        throw new Error(step + ' failed: ' + response.status + ' ' + response.body)
    }

    return json(response.body)
}

function headersFor(token) {
    const headers = {'Content-Type': 'application/json'}

    if (token) {
        headers.Authorization = 'Bearer ' + token
    }

    return headers
}

function randomUuid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (symbol) => {
        const random = Math.floor(Math.random() * 16)

        return (symbol === 'x' ? random : (random & 3) | 8).toString(16)
    })
}

function testOwnerId() {
    const found = answerOf(
        http.get(HANKO_ADMIN + '/users?email=' + encodeURIComponent(TEST_OWNER_EMAIL), {headers: headersFor()}),
        'Looking up the test user',
    )

    if (found.length > 0) {
        return found[0].id
    }

    const user = {emails: [{address: TEST_OWNER_EMAIL, is_primary: true, is_verified: true}]}

    return answerOf(
        http.post(HANKO_ADMIN + '/users', {headers: headersFor(), body: JSON.stringify(user)}),
        'Creating the test user',
    ).id
}

const session = answerOf(
    http.post(HANKO_ADMIN + '/sessions', {headers: headersFor(), body: JSON.stringify({user_id: testOwnerId()})}),
    'Asking for a session of the test user',
)
const token = session.session_token
const mapName = randomUuid()
const map = answerOf(
    http.post(API + '/v1/map', {
        headers: headersFor(token),
        body: JSON.stringify({type: 'FeatureCollection', name: mapName, features: []}),
    }),
    'Creating the map',
)

output.ownerToken = token
output.mapId = map.id
output.mapName = mapName

if (MAP_KIND === 'bot') {
    answerOf(
        http.put(API + '/v2/maps/' + map.id + '/bot', {headers: headersFor(token), body: JSON.stringify(BOT)}),
        'Configuring the bot',
    )
}

output.token = answerOf(
    http.post(API + '/v2/maps/' + map.id + '/invitations', {headers: headersFor(token), body: ''}),
    'Creating the invitation',
).token
