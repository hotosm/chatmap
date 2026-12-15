const WHOLE_NUMBER = /^[0-9]+$/;

export function optionIndexOfNumber(typed: string, optionCount: number): number | null {
    const trimmed = typed.trim();

    if (!WHOLE_NUMBER.test(trimmed)) {
        return null;
    }

    return indexOfOptionNumber(Number(trimmed), optionCount);
}

export function indexOfOptionNumber(optionNumber: number, optionCount: number): number | null {
    const isAnOptionOfTheList = Number.isInteger(optionNumber) && optionNumber >= 1 && optionNumber <= optionCount;

    return isAnOptionOfTheList ? optionNumber - 1 : null;
}
