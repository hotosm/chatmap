export type ConnectivityOptions = {
    check: () => Promise<boolean>;
};

export type Connectivity = {
    online(): boolean;
    subscribe(listener: () => void): () => void;
    onReconnect(listener: () => void): () => void;
    start(): void;
    stop(): void;
    networkChanged(): void;
    reachability(answered: boolean): void;
};
