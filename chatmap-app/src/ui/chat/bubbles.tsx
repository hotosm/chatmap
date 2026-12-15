import {useState, type ReactNode} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import {colors} from '@/ui/theme';

import {formatMessageTime} from './format-message-time';

function Footer({time, marks}: {time: number; marks?: ReactNode}) {
    const [now] = useState(() => Date.now());

    return (
        <View style={styles.markRow}>
            <Text style={styles.time}>{formatMessageTime(time, now)}</Text>
            {marks}
        </View>
    );
}

export function SentBubble({children, time, marks}: {children: ReactNode; time: number; marks?: ReactNode}) {
    return (
        <View style={styles.message}>
            {children}
            <Footer time={time} marks={marks} />
        </View>
    );
}

export function TextBubble({text, time, marks}: {text: string; time: number; marks?: ReactNode}) {
    return (
        <View style={[styles.message, styles.textMessage]}>
            <Text style={styles.text}>{text}</Text>
            <Footer time={time} marks={marks} />
        </View>
    );
}

export function BotBubble({text, options, chosen, tappable, onChoose}: {
    text: string;
    options?: string[];
    chosen?: number | null;
    tappable?: boolean;
    onChoose?: (optionNumber: number) => void;
}) {
    return (
        <View style={styles.bot}>
            <Text style={styles.text}>{text}</Text>
            {options !== undefined && options.length > 0 && (
                <View style={styles.options}>
                    {options.map((option, index) => {
                        const isChosen = chosen === index + 1;

                        return (
                            <Pressable
                                key={index}
                                testID={`option-${index + 1}`}
                                disabled={tappable !== true}
                                accessibilityRole="radio"
                                accessibilityLabel={`${index + 1}. ${option}`}
                                accessibilityState={{checked: isChosen, disabled: tappable !== true}}
                                onPress={() => onChoose?.(index + 1)}
                                style={[styles.option, tappable !== true && !isChosen && styles.optionQuiet]}
                            >
                                <View style={[styles.radio, isChosen && styles.radioChosen]}>
                                    {isChosen && <View style={styles.radioDot} />}
                                </View>
                                <Text style={[styles.text, styles.optionText]}>{`${index + 1}. ${option}`}</Text>
                            </Pressable>
                        );
                    })}
                </View>
            )}
        </View>
    );
}

export function Notice({text, onPress}: {text: string; onPress?: () => void}) {
    return (
        <Pressable disabled={onPress === undefined} onPress={onPress} style={styles.notice}>
            <Text style={styles.noticeText}>{text}</Text>
        </Pressable>
    );
}

const styles = StyleSheet.create({
    message: {
        width: 204,
        paddingTop: 4,
        paddingRight: 4,
        backgroundColor: colors.surface,
        borderRadius: 3,
        boxShadow: '1px 1px 0px rgba(0, 0, 0, 0.05)',
    },
    textMessage: {
        paddingTop: 6,
        paddingLeft: 8,
    },
    markRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 6,
        paddingVertical: 2,
    },
    text: {
        color: colors.text,
        fontSize: 14,
    },
    bot: {
        alignSelf: 'flex-start',
        minWidth: 204,
        maxWidth: 280,
        gap: 2,
        paddingVertical: 6,
        paddingHorizontal: 8,
        backgroundColor: '#E8EEF7',
        borderRadius: 3,
    },
    time: {
        color: colors.textMuted,
        fontSize: 12,
    },
    options: {
        marginTop: 4,
    },
    option: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 40,
        paddingVertical: 8,
    },
    optionText: {
        flex: 1,
    },
    optionQuiet: {
        opacity: 0.55,
    },
    radio: {
        width: 18,
        height: 18,
        borderRadius: 9,
        borderWidth: 1.5,
        borderColor: colors.textMuted,
        alignItems: 'center',
        justifyContent: 'center',
    },
    radioChosen: {
        borderColor: '#344F7B',
    },
    radioDot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: '#344F7B',
    },
    notice: {
        paddingVertical: 8,
    },
    noticeText: {
        color: colors.textMuted,
        fontSize: 14,
    },
});
