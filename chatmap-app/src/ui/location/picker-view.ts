export type Coordinates = {latitude: number; longitude: number};

export type Fix =
    | {status: 'locating'}
    | {status: 'denied'}
    | {status: 'failed'}
    | {status: 'located'; coordinates: Coordinates; accuracy: number | null};

export type Option = {enabled: boolean; detail: string};

export type PickerView = {current: Option; selected: Option; mapNotice: string | null};

function currentOption(fix: Fix): Option {
    switch (fix.status) {
        case 'locating':
            return {enabled: false, detail: 'Locating…'};
        case 'denied':
            return {enabled: false, detail: 'Location permission denied'};
        case 'failed':
            return {enabled: false, detail: 'Could not get your location'};
        case 'located':
            return {
                enabled: true,
                detail: fix.accuracy === null ? 'Located' : `Accurate to ${Math.round(fix.accuracy)} meters`,
            };
    }
}

function selectedOption(mapShown: boolean, mapFailed: boolean, center: Coordinates | null): Option {
    if (!mapShown) {
        return {enabled: false, detail: 'Needs a connection'};
    }

    if (mapFailed) {
        return {enabled: false, detail: 'The map could not load'};
    }

    return center === null
        ? {enabled: false, detail: 'Move the map to place the pin'}
        : {enabled: true, detail: 'Move the map to place the pin'};
}

export function pickerView(state: {
    fix: Fix;
    mapShown: boolean;
    mapFailed: boolean;
    center: Coordinates | null;
}): PickerView {
    const {fix, mapShown, mapFailed, center} = state;
    const mapNotice =
        mapShown && !mapFailed
            ? null
            : `${mapFailed ? 'The map could not load.' : 'The map needs a connection.'} You can still send your current location.`;

    return {current: currentOption(fix), selected: selectedOption(mapShown, mapFailed, center), mapNotice};
}
