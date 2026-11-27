import {Stack} from 'expo-router';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
// Defines the weather check that also runs while the app is closed; it must be defined at start-up.
import '../components/weatherTask';

// Gestures (the draggable sheets) only work inside this root view.
export default function Layout(){
 return <GestureHandlerRootView style={{flex:1}}><Stack screenOptions={{headerShown:false}}/></GestureHandlerRootView>;
}
