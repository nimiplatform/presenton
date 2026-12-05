import { combineReducers, configureStore } from "@reduxjs/toolkit";

import presentationGenerationReducer from "./slices/presentationGeneration";
import pptGenUploadReducer from "./slices/presentationGenUpload";
import userConfigReducer from "./slices/userConfig";
import undoRedoReducer from "./slices/undoRedoSlice";

const reduce = combineReducers({
  presentationGeneration: presentationGenerationReducer,
  pptGenUpload: pptGenUploadReducer,
  userConfig: userConfigReducer,
  undoRedo: undoRedoReducer,
});
export const store = configureStore({
  reducer: (state: ReturnType<typeof reduce> | undefined, action) =>
    reduce(action.type === "webWorkspace/closed" ? undefined : state, action),
});

// Infer the `RootState` and `AppDispatch` types from the store itself
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
