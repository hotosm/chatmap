import {router} from 'expo-router';

import {ErrorScreen} from '@/components/ui';

export default function ErrorRoute() {
    return <ErrorScreen onBack={() => router.dismissTo('/')} />;
}
