const API = 'http://localhost:8000'

if (output.mapId) {
    const response = http.delete(API + '/v1/map/' + output.mapId, {
        headers: {Authorization: 'Bearer ' + output.ownerToken},
    })

    if (!response.ok) {
        throw new Error('Deleting the test map failed: ' + response.status + ' ' + response.body)
    }
}
