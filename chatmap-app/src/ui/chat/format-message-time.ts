const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatMessageTime(time: number, now: number): string {
    const moment = new Date(time);
    const today = new Date(now);
    const clock = `${String(moment.getHours()).padStart(2, '0')}:${String(moment.getMinutes()).padStart(2, '0')}`;
    const sameYear = moment.getFullYear() === today.getFullYear();
    const sameDay = sameYear && moment.getMonth() === today.getMonth() && moment.getDate() === today.getDate();

    if (sameDay) {
        return clock;
    }

    const date = `${moment.getDate()} ${MONTHS[moment.getMonth()]}`;

    return sameYear ? `${date} ${clock}` : `${date} ${moment.getFullYear()} ${clock}`;
}
